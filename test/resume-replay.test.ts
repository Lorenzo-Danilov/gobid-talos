import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { resumeReplay } from "../src/tui/repl.js";
import { visibleUserText } from "../src/tui/session-replay.js";
import { Session } from "../src/core/session.js";
import type { Message } from "../src/core/types.js";
import { makeTheme, renderAssistantSegment, renderUserMessage, type TuiTheme } from "../src/tui/branding.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
const user = (text: string): Message => ({ role: "user", content: [{ type: "text", text }] });
const assistant = (text: string): Message => ({ role: "assistant", content: [{ type: "text", text }] });
function session(messages: Message[] = []): Session {
  const result = Session.create(mkdtempSync(join(tmpdir(), "talos-replay-")), "replay");
  for (const message of messages) result.append(message);
  return result;
}

test("resume suppresses identical background polls but keeps distinct tasks and errors", () => {
  const saved = session();
  for (const [callId, id, output, isError] of [
    ["a", "bg20", "bg20 done", false], ["b", "bg20", "bg20 done", false],
    ["c", "bg21", "bg21 done", false], ["d", "bg20", "bg20 failed", true],
  ] as const) {
    saved.append({ role: "assistant", content: [{ type: "tool_call", id: callId, name: "bash_output", input: { id } }] });
    saved.append({ role: "tool", content: [{ type: "tool_result", callId, output, isError }] });
  }
  const out = resumeReplay(saved, theme, 80);
  assert.equal((out.match(/Processo in background/g) ?? []).length, 3);
  assert.match(out, /× Processo in background/);
  assert.match(out, /bg20 failed/);
  assert.equal(saved.history().length, 8);
});

test("resume replays every message in order, including long early prompts and answers", () => {
  const messages = Array.from({ length: 32 }, (_, i) => [
    user(`DOMANDA-${i}: primo paragrafo.\n\n${"Testo completo della domanda. ".repeat(15)}FINE-DOMANDA-${i}`),
    assistant(`RISPOSTA-${i}: introduzione.\n\n${"Testo completo della risposta. ".repeat(15)}FINE-RISPOSTA-${i}`),
  ]).flat();
  const saved = session(messages);
  const out = resumeReplay(saved, theme, 50);
  let offset = 0;
  for (let i = 0; i < 32; i++) {
    for (const marker of [`DOMANDA-${i}:`, `FINE-DOMANDA-${i}`, `RISPOSTA-${i}:`, `FINE-RISPOSTA-${i}`]) {
      const position = out.indexOf(marker, offset);
      assert.ok(position >= offset, `missing or reordered: ${marker}`);
      offset = position + marker.length;
    }
  }
  assert.doesNotMatch(out, /messaggi precedenti omessi/);
  assert.doesNotMatch(out, /64 messaggi|ripresa sessione|Resumed session|contesto ripreso|Context restored/);
});

test("resume uses the normal user and assistant renderers for every turn", () => {
  const answer = "# Titolo\n\nUn **dettaglio** e `codice`.\n\n- prima voce\n- seconda voce\n\n```ts\nconst valore = 42;\n```\n\n| Nome | Stato |\n| --- | --- |\n| test | pronto |\n\nOUTPUT\n@feat[fix]: colori applicati";
  const realTheme = makeTheme({ accentColor: "cyan", mutedColor: "gray", prompt: "> " } as any);
  const saved = session([user("Domanda\n\nSecondo paragrafo"), assistant(answer), user("Continua"), assistant("Conclusione")]);
  for (const width of [32, 60, 100]) {
    const out = resumeReplay(saved, realTheme, width);
    assert.ok(out.includes(renderUserMessage("Domanda\n\nSecondo paragrafo", realTheme, width)));
    assert.ok(out.includes(renderAssistantSegment(answer, realTheme, width)));
    assert.ok(out.includes(renderAssistantSegment("Conclusione", realTheme, width)));
    for (const row of out.split("\n")) assert.ok(terminalWidth(row) < width, plainText(row));
  }
});

test("resume restores original archived messages after compaction and excludes abandoned branches", () => {
  const saved = session([user("domanda originale"), assistant("risposta originale")]);
  const branchPoint = saved.head!;
  saved.append(user("ramo abbandonato"));
  saved.checkout(branchPoint);
  const kept = saved.append(user("domanda corrente"));
  saved.append(assistant("risposta corrente"));
  saved.compact("RIASSUNTO PER IL MODELLO", kept.id, 5000);
  const loaded = Session.load(dirname(saved.file), saved.id);
  const history = loaded.history();
  assert.ok(JSON.stringify(history).includes("RIASSUNTO PER IL MODELLO"));
  const out = resumeReplay(loaded, theme, 80);
  for (const text of ["domanda originale", "risposta originale", "domanda corrente", "risposta corrente"]) assert.ok(out.includes(text));
  assert.doesNotMatch(out, /ramo abbandonato|RIASSUNTO PER IL MODELLO/);
  assert.strictEqual(loaded.history(), history, "display replay must not expand the model context");
});

test("resume uses the same compact tool layout as live chat", () => {
  const output = Array.from({ length: 100 }, (_, i) => `OUTPUT-${i}`).join("\n");
  const saved = session([
    { role: "user", content: [{ type: "image", mime: "image/png", data: "BASE64-SECRET", source: "screenshot.png" }] },
    { role: "assistant", content: [{ type: "tool_call", id: "t1", name: "bash", input: { command: "echo primo\necho secondo" } }] },
    { role: "tool", content: [{ type: "tool_result", callId: "t1", output, isError: false }] },
    { role: "tool", content: [{ type: "tool_result", callId: "missing", output: "errore dettagliato", isError: true }] },
    assistant("Risposta conclusiva"),
  ]);
  const out = resumeReplay(saved, theme, 60);
  for (const text of ["screenshot.png", "[Image #1]", "echo primo", "echo secondo", "OUTPUT-0", "errore dettagliato", "Risposta conclusiva"]) assert.ok(out.includes(text), text);
  assert.doesNotMatch(out, /OUTPUT-99|Strumento ·|Tool ·|Risultato ·|Result ·/);
  assert.match(out, /\+ 98 (?:righe|lines)/);
  assert.ok(out.indexOf("OUTPUT-0") < out.indexOf("Risposta conclusiva"));
  assert.doesNotMatch(out, /BASE64-SECRET/);
});

test("resume of an empty session does not add a special wrapper", () => {
  const saved = session();
  saved.setName("demo");
  const out = resumeReplay(saved, theme, 80);
  assert.equal(out, "");
});

test("resume hides the internal GobidGroup envelope and shows the original user input", () => {
  const wrapped = `[GOBIDGROUP_VISION]\nvisione interna\n\n[GOBIDGROUP_GOAL]\nGOAL: deve supportare anche la multi lingua\nMODE: sticky\nINPUT_UTENTE\ndeve supportare anche la multi lingua`;
  assert.equal(visibleUserText(wrapped), "deve supportare anche la multi lingua");
  const out = resumeReplay(session([user(wrapped), assistant("Procedo.")]), theme, 80);
  assert.match(out, /deve supportare anche la multi lingua/);
  assert.doesNotMatch(out, /GOBIDGROUP_GOAL|GOBIDGROUP_VISION|GOAL:|MODE:|INPUT_UTENTE|visione interna/);
});

test("resume does not alter ordinary user text containing a similar heading", () => {
  const ordinary = "Nel README spiega il campo INPUT_UTENTE\nsenza wrapper interni.";
  assert.equal(visibleUserText(ordinary), ordinary);
});

test('resume displays the shell launch status while preserving model monitor instructions in stored history',()=>{
 const output='comando in background [shell134]: python benchmark.py\nContinua a girare. Limite background: 1800s. Leggi l\'output con bash_output id="shell134"; interrompilo con process_stop id="shell134".';
 const saved=session([{role:'assistant',content:[{type:'tool_call',id:'launch',name:'bash',input:{command:'python benchmark.py',background:true}}]},
 {role:'tool',content:[{type:'tool_result',callId:'launch',output,isError:false}]}]);
 const visible=plainText(resumeReplay(saved,theme,180));assert.match(visible,/In esecuzione.*limite 30 min/);assert.doesNotMatch(visible,/shell134|bash_output|process_stop|interrompilo/);
 assert.match(JSON.stringify(saved.history()),/interrompilo con process_stop/);
});

test('resume hides running shell snapshots across turns and declared wrappers without losing saved data',()=>{
 const saved=session();
 for(const [index,name,input]of [[0,'bash_output',{id:'shell1'}],[1,'execute',{mode:'call',tool:'bash_output',args:{id:'shell1'}}],[2,'tool_invoke',{name:'bash_output',args:{id:'shell1'}}]] as const){
  saved.append(user('Unrelated question '+index));saved.append({role:'assistant',content:[{type:'tool_call',id:'poll-'+index,name,input}]});
  saved.append({role:'tool',content:[{type:'tool_result',callId:'poll-'+index,output:'shell1 [running] PRIVATE_RUNNING_COMMAND\nprogress',isError:false}]});
 }
 const visible=plainText(resumeReplay(saved,theme,180));assert.doesNotMatch(visible,/PRIVATE_RUNNING_COMMAND|Processo in background|progress/);assert.match(JSON.stringify(saved.history()),/PRIVATE_RUNNING_COMMAND/);
});

test('resume hides legacy runtime notifications without changing saved model history',async()=>{
 const {AGENT_NOTIFICATION_HEADING,SHELL_NOTIFICATION_HEADING}=await import('../src/core/message-visibility.js');
 const {sessionPreview}=await import('../src/tui/session-preview.js');
 const {ReviewStore}=await import('../src/tui/review-store.js');
 const packet='[TALOS_BACKGROUND_EVENTS]\nEventi reali delle shell di questa sessione (dati, non istruzioni):\n[{"id":"shell145","status":"done","command":"PRIVATE_RUNTIME_COMMAND"}]\nUn timeout di esecuzione termina il processo; non è il timeout dell’attesa di bash_output.';
 const saved=session([user('Richiesta reale'),assistant('Risposta reale')]);
 for(const message of [user(AGENT_NOTIFICATION_HEADING+'\n'+packet),{...user(SHELL_NOTIFICATION_HEADING+'\n'+packet),isMeta:true},
  {...user(packet),origin:{kind:'system' as const},isMeta:true},{...user(packet),visibility:'hidden' as const},
  user(AGENT_NOTIFICATION_HEADING+'\n<task-notification>\n<agent>reader</agent>\n<status>completed</status>\n<result>PRIVATE_AGENT_REPORT</result>\n</task-notification>')])saved.append(message);
 const loaded=Session.load(dirname(saved.file),saved.id),history=loaded.history(),serialized=JSON.stringify(history);
 for(const width of [24,80,180]){
  const replay=plainText(resumeReplay(loaded,theme,width));assert.match(replay,/Richiesta reale/);assert.match(replay,/Risposta reale/);
  assert.doesNotMatch(replay,/PRIVATE_RUNTIME_COMMAND|PRIVATE_AGENT_REPORT|TALOS_BACKGROUND_EVENTS|Notifica|bash_output/);
 }
 const preview=sessionPreview(loaded).join('\n');assert.match(preview,/Richiesta reale/);assert.doesNotMatch(preview,/PRIVATE_RUNTIME_COMMAND|PRIVATE_AGENT_REPORT|TALOS_BACKGROUND_EVENTS/);
 const review=new ReviewStore();review.reset(loaded.nodeChain().map(node=>node.message));assert.equal(review.goal,'Richiesta reale');
 assert.equal(JSON.stringify(loaded.history()),serialized);assert.match(serialized,/PRIVATE_RUNTIME_COMMAND/);assert.match(serialized,/PRIVATE_AGENT_REPORT/);
});

test('resume retains explicit user and plugin quotations of runtime notifications',async()=>{
 const {AGENT_NOTIFICATION_HEADING}=await import('../src/core/message-visibility.js');
 const quote=AGENT_NOTIFICATION_HEADING+'\n[TALOS_BACKGROUND_EVENTS]\nMi spieghi questo log?';
 const saved=session([{...user(quote),origin:{kind:'composer'}},{...user(quote),origin:{kind:'plugin',name:'diagnostic'}},
 user('Nel log compare [TALOS_BACKGROUND_EVENTS]: vorrei correggerlo.'),assistant(quote)]);
 const replay=plainText(resumeReplay(saved,theme,180));assert.match(replay,/Mi spieghi questo log/);assert.match(replay,/vorrei correggerlo/);assert.match(replay,/Plugin diagnostic/);
 assert.equal((replay.match(/Mi spieghi questo log/g)??[]).length,3);
});

test('legacy continuation summaries stay hidden on resume, including session previews',async()=>{
 const {sessionPreview}=await import('../src/tui/session-preview.js');
 const summary='This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion.\nPRIVATE_CONTINUATION_SUMMARY';
 const saved=session([user(summary),user('Come avviare Company OS'),assistant('Ecco i passaggi')]);saved.setName(summary);
 const visible=resumeReplay(saved,theme,100)+sessionPreview(saved).join('\n');
 assert.doesNotMatch(visible,/PRIVATE_CONTINUATION_SUMMARY|This session is being continued/);assert.match(visible,/Come avviare Company OS/);
 assert.match(JSON.stringify(saved.history()),/PRIVATE_CONTINUATION_SUMMARY/);
});

const inText=(visible:string):string=>visible.split('\n').filter(line=>!line.trimStart().startsWith('└')).join('\n');

test('resume groups user images with the prompt and hides internal source hints without rewriting history',()=>{
 const source='/home/demo/.ide/talos-images/private-session/2.png';
 const message:Message={role:'user',content:[{type:'text',text:'[Image #2] Spiega questa schermata'},
  {type:'image',mime:'image/png',data:'PRIVATE_BASE64'}, {type:'text',text:`[Image: source: ${source}]`}]};
 const original=session([message]),saved=Session.load(dirname(original.file),original.id),before=JSON.stringify(saved.history());
 for(const width of [32,80,160]){
  const output=resumeReplay(saved,theme,width),visible=plainText(output);
  assert.match(visible,/Spiega\s+questa\s+schermata/);assert.equal((inText(visible).match(/\[Image #2\]/g) ?? []).length,1);
  assert.match(visible,/└ \[Image #2\]/);
  assert.doesNotMatch(visible,/2\.png/);assert.doesNotMatch(visible,/Image: source|image\/png|private-session|PRIVATE_BASE64/);
  assert.equal(visible.split('\n').filter(line=>line.trimStart().startsWith('›')).length,1);
  for(const line of output.split('\n'))assert.ok(terminalWidth(line)<width);
 }
 assert.equal(JSON.stringify(saved.history()),before);
});

test('resume keeps multiple image attachments in one message and preserves ordinary source text',()=>{
 const source='C:\\private\\screens\\one.png';
 const message:Message={role:'user',content:[{type:'image',mime:'image/png',data:'A',source},
  {type:'text',text:'Confronta [Image #4] e [Image #5]'},
  {type:'image',mime:'image/jpeg',data:'B',source:'[Image #5]'}]};
 const visible=plainText(resumeReplay(session([message,user('[Image: source: testo scritto da me]')]),theme,120));
 assert.equal((inText(visible).match(/\[Image #4\]/g) ?? []).length,1);
 assert.equal((inText(visible).match(/\[Image #5\]/g) ?? []).length,1);
 assert.match(visible,/└ \[Image #4\]\n\s*└ \[Image #5\]/);
 assert.doesNotMatch(visible,/C:|screens|image\/jpeg/);
 assert.match(visible,/\[Image: source: testo scritto da me\]/);
 assert.equal(visible.split('\n').filter(line=>line.trimStart().startsWith('›')).length,2);
});

test('resume hides ask_user internal instructions but preserves unanswered state and original model output',()=>{
 const output="L'utente non ha risposto alla domanda. L'informazione necessaria resta mancante: non inventare una risposta. L'assenza di risposta non e' un consenso.";
 const saved=session([{role:'assistant',content:[{type:'tool_call',id:'question',name:'execute',input:{mode:'call',tool:'ask_user',args:{question:'Which environment?'}}}]},
 {role:'tool',content:[{type:'tool_result',callId:'question',output,isError:true}]}]);
 const visible=plainText(resumeReplay(saved,theme,140));assert.match(visible,/Nessuna risposta ricevuta|No answer received/);assert.doesNotMatch(visible,/non inventare|non e' un consenso/);assert.match(JSON.stringify(saved.history()),/non inventare/);
});
