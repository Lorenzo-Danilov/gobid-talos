import {visibleReasoning,reasoningRows,reasoningTitle} from "./reasoning-transcript.js";
import {modReplayRenderer, type ReplayDecorator} from "./mod-session-replay.js";
import {replayImagePrompt} from "./replay-attachments.js";
import {hiddenConversationMessage} from "../core/message-visibility.js";
import { activityArchives, activityArchiveLink } from "./activity-history.js";
import { visiblePromptText } from "../core/prompt-origin.js";
import type { Session } from "../core/session.js";
import { parseShellMessage } from "../core/user-shell.js";
import type { ImagePart, Message, ToolCallPart, ToolResultPart } from "../core/types.js";
import { renderAnswerRule, renderAssistantSegment, renderUserMessage, type TuiTheme } from "./branding.js";
import { backgroundTaskId, commandOutput, commandPreview, commandResultState, commandDescription, commandSource } from "./command-transcript.js";
import { processCallTitle, rememberProcess } from "./process-title.js";
import { rememberComputerTargets } from "./computer-presentation.js";
import { processRow } from "./process-row.js";
import { tr } from "./i18n.js";
import { discoveryNotice } from "./discovery-notice.js";
import { discoveryCorrection } from "./tool-activity.js";
import { userQuestionOutput, livePreview, liveResultSummary, isRunningBackgroundOutput, backgroundOutputId } from "./live-output.js";
import { mcpName, mcpOutput, mcpPreview } from "./mcp-transcript.js";
import { loadedSkill, skillPreview } from "./skill-transcript.js";
import { fitLine, terminalWidth } from "./terminal-text.js";
import { toolArg, toolLabel } from "./tool-presentation.js";
import { writeTeamMessage } from "./team-message-rows.js";
import { operationFailed } from "./operation-rows.js";
import { toolHeadline } from "./tool-result-summary.js";
import { innerCall, readableFailure, teamMessagesIn, teamOrOutput } from "./readable-tool-presentation.js";
import { userAnswerHref, userAnswerRows, userAnswerText, userQuestionRows } from "./user-answer-card.js";
import { peerMessageCard, peerMessageFromText } from "./peer-message-card.js";

export function sessionConversation(session: Session): readonly Message[] {
  return session.nodeChain().map(node => node.message);
}

function finalAnswers(messages: readonly Message[]): ReadonlySet<Message> {
  const answers = new Set<Message>();
  let worked = false, last: Message | undefined;
  const close = (): void => { if (worked && last) answers.add(last); worked = false; last = undefined; };
  for (const message of messages) {
    const called = message.content.some(part => part.type === "tool_call");
    if (message.role === "user" && !message.isMeta) close();
    else if (called) { worked = true; last = undefined; }
    else if (message.role === "assistant" && message.content.some(part => part.type === "text" && part.text.trim())) last ??= message;
  }
  close();
  return answers;
}

export function replaySession(session: Session, control: {
  write(text: string): void;
  quietDiscovery?(): boolean;
  writeConversation?(text: string): void;
  isReplayConversation?(renderer: (columns: number) => string): boolean;
  refreshReplayConversation?(renderer: (columns: number) => string): void;
  setReplayFolds?(folds: readonly {start:number;end:number;summary:string;key:string}[]):void;
  setReplayToolRegions?(regions: readonly { start: number; end: number; callId: string }[]): void;
  replayConversation?(renderer: (columns: number) => string): void;
}, theme: TuiTheme, columns: number): void {
  if (control.replayConversation) control.replayConversation(modReplayRenderer(session, control, theme, (width, decorate) => {
    const regions: { start: number; end: number; callId: string }[] = [];
    const folds: {start:number;end:number;summary:string;key:string}[] = [];
    const text = resumeReplay(session, theme, width, (start, end, callId) => regions.push({ start, end, callId }), decorate, control.setReplayFolds ? fold => folds.push(fold) : undefined, control.quietDiscovery?.());
    control.setReplayToolRegions?.(regions);
    control.setReplayFolds?.(folds);
    return text;
  }));
  else (control.writeConversation ?? control.write).call(control, resumeReplay(session, theme, columns));
}

function attachmentLabel(part: ImagePart): string {
  const source = part.source && !part.source.startsWith("data:") ? ` · ${part.source}` : "";
  return `[${tr("immagine", "image")} · ${part.mime}${source}]`;
}

function genericToolHeader(call: ToolCallPart, theme: TuiTheme, columns: number, failed: boolean): string {
  processCallTitle(call, "replay");
  const inner = { ...call, ...innerCall(call) }, label = toolLabel(inner.name);
  const arg = livePreview(toolArg(inner), columns - terminalWidth(label) - 9);
  return fitLine(" " + (failed ? theme.red("× ") : theme.accent("▸ ")) + theme.bold(theme.silver(label)) + " " + theme.dim(arg), Math.max(1, columns - 1));
}

export function visibleUserText(text: string): string {
  const shell = text.includes("<bash-input>") ? parseShellMessage(text) : null;
  if (shell) {
    const output = [shell.stdout, shell.stderr].filter(Boolean).join("\n").split("\n");
    return [`! ${shell.command}`, ...output.slice(0, 12), ...(output.length > 12 ? ["…"] : [])].join("\n");
  }
  if (!text.includes("[GOBIDGROUP_GOAL]")) return text;
  const markers = [...text.matchAll(/(?:^|\r?\n)INPUT_UTENTE\r?\n/g)];
  const marker = markers.at(-1);
  if (marker?.index === undefined) return text;
  return text.slice(marker.index + marker[0].length).trim();
}

export function resumeReplay(session: Session, theme: TuiTheme, columns: number, region?: (start: number, end: number, callId: string) => void, decorate?: ReplayDecorator, fold?: (region:{start:number;end:number;summary:string;key:string})=>void, quietDiscovery = false): string {
  const archives = activityArchives(session);
  const messages: readonly Message[] = session.nodeChain().flatMap(node => [node.message,
    ...archives.filter(archive => archive.afterNodeId === node.id).map(archive => ({ role: "assistant" as const,
      content: [{ type: "text" as const, text: activityArchiveLink(archive) }] }))]);
  const blocks: string[] = [];
  let lineCount = 0;
  const out = { push(text: string): void { blocks.push(text); lineCount += text.split("\n").length - 1; }, join: (_separator: string) => blocks.join("") };
  const calls = new Map<string, ToolCallPart>();
  const backgroundPolls = new Map<string, string>();
  const results = new Map<string, ToolResultPart>();
  for (const message of messages) {
    for (const part of message.content) if (part.type === "tool_result" && !results.has(part.callId)) results.set(part.callId, part);
  }

  const attachment = (part: ImagePart, role: Message["role"]): void => {
    const caption = attachmentLabel(part);
    if (role === "user") out.push(renderUserMessage(caption, theme, columns));
    else out.push(fitLine(theme.dark(" └ ") + theme.dim(caption), Math.max(1, columns - 1)) + "\n");
  };

  const identities = new Map(session.nodeChain().map(node => [node.message, node.id]));
  let synthetic = 0;
  const visible = messages.filter(message => !hiddenConversationMessage(message));
  const answers = finalAnswers(visible);
  for (const message of visible) {
    const messageId = identities.get(message) ?? `archive-${synthetic++}`;
    const thinking = visibleReasoning(message);
    if(thinking.trim()){
      out.push("\n");
      const start=lineCount,rows=reasoningRows(thinking,theme,columns),summary=reasoningTitle(theme,columns);
      out.push((fold?rows.join("\n"):[summary,...rows.slice(0,2)].join("\n"))+"\n");
      fold?.({start,end:lineCount,summary,key:"reasoning:"+messageId});
    }
    let textBlock = 0;
    const drawText = (component: string, text: string, native: (text: string) => string): string => decorate
      ? decorate({component, requestId: `${messageId}:${textBlock++}`, props: {text, ...(component === "UserMessage" ? {origin: message.origin ?? {kind: "composer"}, isExpanded: false} : {})}}, value => native(value ?? text))
      : native(text);
    const drawTool = (component: string, call: ToolCallPart, result: ToolResultPart | undefined, native: string): string => decorate
      ? decorate({component, requestId: call.id, props: {tool_use_id: call.id, tool: call.name, ...(component === "ToolUse" ? {input: call.input, isRunning: false, isError: !!result?.isError} : {output: result?.structuredContent ?? result?.output, isError: !!result?.isError})}}, () => native)
      : native;
    if (message.role === "user" && !message.isMeta && message.origin?.kind !== "plugin") {
      const attachedPrompt = replayImagePrompt(message);
      if (attachedPrompt !== undefined) {
        out.push(drawText("UserMessage", visibleUserText(attachedPrompt), text => renderUserMessage(text, theme, columns)));
        continue;
      }
    }
    let text = "";
    const flushText = (): void => {
      if (!text.trim()) { text = ""; return; }
      if (message.role === "user" && message.origin?.kind === "plugin") out.push(renderAssistantSegment(`Plugin ${message.origin.name}\n${visiblePromptText(message)}`, theme, columns));
      else if (message.role === "user" && message.isMeta) out.push(renderAssistantSegment(text, theme, columns));
      else if (message.role === "user" && peerMessageFromText(text)) {
        const peer = peerMessageFromText(text)!;
        const card = peerMessageCard(peer.from, peer.text, columns, theme, "read");
        out.push("\n" + card.header + "\n");
        const start = lineCount;
        if (fold) {
          out.push(card.body.join("\n") + "\n");
          fold({ start, end: lineCount, summary: card.summary, key: "peer:" + messageId });
        } else out.push(card.summary + "\n");
      }
      else if (message.role === "user") out.push(drawText("UserMessage", visibleUserText(text), text => renderUserMessage(text, theme, columns)));
      else if (message.role === "assistant") {
        if (answers.has(message)) out.push(renderAnswerRule(theme, columns));
        out.push(drawText("AssistantMessage", text, text => renderAssistantSegment(text, theme, columns)));
      }
      text = "";
    };

    for (const part of message.content) {
      if (part.type === "text") {
        text += (text ? "\n\n" : "") + part.text;
        continue;
      }
      flushText();
      if (part.type === "image") {
        attachment(part, message.role);
        continue;
      }
      if (part.type === "tool_call") {
        const callStart = lineCount;
        calls.set(part.id, part);
        if (backgroundOutputId(part)!==undefined) continue;
        if (part.name === "gobidgroup_mark") continue;
        const result = results.get(part.id);
        if (part.name === "resolve") {
          const failed = Boolean(result?.isError) && !discoveryCorrection(result?.output ?? "");
          if (quietDiscovery && !failed) continue;
          out.push(drawTool("ToolUse", part, result, "\n" + discoveryNotice(part, columns, failed ? theme.red : theme.dim, failed ? "failed" : "read") + "\n"));
          continue;
        }
        const skill = loadedSkill(part);
        const source = part.name === "bash" ? commandSource(part) : undefined;
        const native = skill ? "\n" + skillPreview(skill, theme, columns, result?.isError ? "error" : result ? "ok" : "running").join("\n") + "\n"
          : mcpName(part.name) ? "\n" + mcpPreview(part, theme, columns, result?.isError ? "error" : result ? "ok" : "stopped").join("\n") + "\n"
          : source !== undefined ? "\n" + commandPreview(source, theme, columns, result ? commandResultState(result.output, result.isError) : "stopped", commandDescription(part)).lines.join("\n") + "\n"
          : part.name === "ask_user" ? "\n" + userQuestionRows(part.input["question"], columns, theme).join("\n") + "\n"
          : "\n" + genericToolHeader(part, theme, columns, operationFailed(part, result?.output ?? "", result?.isError)) + "\n";
        out.push(drawTool("ToolUse", part, result, native));
        region?.(callStart, lineCount, part.id);
        continue;
      }
      if (part.type === "tool_result") {
        const resultStart = lineCount;
        const call = calls.get(part.callId);
        const launched = backgroundTaskId(part.output);
        if (call && launched) rememberProcess(launched, call, "replay");
        rememberComputerTargets(part.output);
        const pollId=call?backgroundOutputId(call):undefined;
        if (call && pollId!==undefined) {
          if(!part.isError&&isRunningBackgroundOutput(part.output))continue;
          const id = pollId;
          const snapshot = JSON.stringify([part.isError ?? false, part.output, part.media]);
          if (backgroundPolls.get(id) === snapshot) continue;
          backgroundPolls.set(id, snapshot);
        }
        if (call?.name === "gobidgroup_mark" || call?.name === "resolve") continue;
        const resultBlocks: string[] = [];
        const skill = call && loadedSkill(call);
        if (call && pollId !== undefined) {
          resultBlocks.push("\n" + processRow(call, part, theme, columns, "replay") + "\n");
        } else if (skill) {
          if (part.isError) resultBlocks.push(commandOutput(part.output, theme, columns, true).join("\n") + "\n");
        } else if (call && mcpName(call.name)) {
          resultBlocks.push(mcpOutput(part.output, part.isError, theme, columns).join("\n") + "\n");
        } else if (call?.name === "bash" && commandSource(call) !== undefined) {
          resultBlocks.push(commandOutput(part.output, theme, columns, Boolean(part.isError)).join("\n") + "\n");
        } else if (call && userAnswerText(call, part)) {
          const answer = userAnswerText(call, part)!;
          resultBlocks.push(userAnswerRows(answer, userAnswerHref(part.callId, call.input["question"], answer), columns, theme).join("\n") + "\n");
        } else {
          const summary = liveResultSummary(part.isError ? userQuestionOutput(call, part) : teamOrOutput(call, userQuestionOutput(call, part)), call?.name === "resolve" ? tr("Strumenti pronti", "Tools ready") : part.isError ? readableFailure(call, part.output) : call ? toolHeadline(call, part.output, false) : null, columns);
          resultBlocks.push(fitLine(theme.dark(" └ ")
            + (part.isError ? theme.red(summary) : theme.dim(summary)), Math.max(1, columns - 1)) + "\n");
        }
        const nativeResult = resultBlocks.join("");
        out.push(call ? drawTool("ToolResult", call, part, nativeResult) : nativeResult);
        for (const message of call && !part.isError ? teamMessagesIn(call, part.output) : [])
          writeTeamMessage({ write: text => out.push(text), logLength: () => lineCount, ...(fold ? { fold: (start: number, end: number, summary: string) => { fold({ start, end, summary, key: "team-message:" + part.callId + ":" + start }); return 0; } } : {}) }, message, columns, theme);
        for (const media of part.media ?? []) attachment(media, "tool");
        if (lineCount > resultStart) region?.(resultStart, lineCount, part.callId);
      }
    }
    flushText();
  }
  return out.join("");
}
