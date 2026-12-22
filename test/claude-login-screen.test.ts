import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { ClaudeLoginScreen, claudeAuthorizationUrl } from "../src/tui/claude-login-screen.js";
import { runClaudeLogin, claudeLoginLaunch } from "../src/tui/claude-login.js";
import type { TuiTheme } from "../src/tui/branding.js";
import type { TerminalScreen } from "../src/tui/terminal-screen.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
const theme=new Proxy({}, {get:()=>(text:string)=>text}) as TuiTheme;
const url="https://claude.com/cai/oauth/authorize?code=true&client_id=test&state=private-state&code_challenge=challenge";
function fixture() {
 const submitted:string[]=[],opened:string[]=[],copied:string[]=[];let cancels=0;
 const screen=new ClaudeLoginScreen(()=>theme,{refresh:()=>{},cancel:()=>{cancels++;},submit:code=>{submitted.push(code);return true;},open:async link=>{opened.push(link);return true;},copy:async link=>{copied.push(link);return true;}});
 return {screen,submitted,opened,copied,get cancels(){return cancels;}};
}
test("official authorization URL can be assembled across chunks without showing query strings or raw CLI output",()=>{
 const f=fixture();
 f.screen.ingest("stdout","Opening browser to sign in...\nIf the browser didn't open, visit: "+url.slice(0,40));
 f.screen.key("l",{});assert.equal(f.copied.length,0);
 f.screen.ingest("stdout",url.slice(40)+"\nPaste code here if prompted > ");
 for(const width of [24,40,58,80,120]) {
  const rows=f.screen.render(width,30),text=plainText(rows.join("\n"));
  assert.match(text,/TALOS/);assert.doesNotMatch(text,/client_id|private-state|Opening browser|Paste code here/);
  for(const line of rows)assert.ok(terminalWidth(line)<width);
 }
 f.screen.key("",{ctrl:true,name:"l"});assert.deepEqual(f.copied,[url]);
 f.screen.key("",{ctrl:true,name:"o"});assert.deepEqual(f.opened,[url]);
});
test("code input stays masked, arrow keys are ignored and submission uses only the official CLI stdin",()=>{
 const f=fixture(),code="authorization-code#expected-state";
 f.screen.ingest("stdout",url+"\nPaste code here if prompted > ");
 f.screen.key("\x1b[A",{name:"up"});f.screen.paste(code);
 assert.ok(!plainText(f.screen.render(80,30).join("\n")).includes(code));
 f.screen.key("",{name:"return"});assert.deepEqual(f.submitted,[code]);
 f.screen.key("",{name:"return"});assert.equal(f.submitted.length,1);
 f.screen.dispose();assert.equal(f.cancels,1);
});
test("only official authorization links are clickable; completion does not cancel and clears private input",()=>{
 for(const candidate of ["https://evil.test/oauth/authorize","https://claude.com.evil.test/oauth/authorize","https://claude.com/callback?code=secret","http://claude.com/oauth/authorize","https://user:pass@claude.com/oauth/authorize"])assert.equal(claudeAuthorizationUrl(candidate),undefined);
 const f=fixture();f.screen.paste("private-code");f.screen.complete();f.screen.dispose();assert.equal(f.cancels,0);
 assert.ok(!f.screen.render(80,30).join("\n").includes("private-code"));
});

test("PTY integration preserves CLI TTY detection and manual code entry without terminal takeover",async t=>{
 const program=`if(!process.stdin.isTTY||!process.stdout.isTTY)process.exit(9);console.log(${JSON.stringify(url)});process.stdout.write('Paste code here if prompted > ');require('node:readline').createInterface({input:process.stdin,output:process.stdout}).on('line',line=>process.exit(line.trim()==='abc#state'?0:8));`;
 const launch=claudeLoginLaunch([process.execPath,"-e",program]);if(!launch){t.skip("System PTY unavailable");return;}
 let panel:TerminalScreen|undefined,dismissed=0,submitted=false;
 const result=await runClaudeLogin({command:[process.execPath,"-e",program],env:process.env,theme,
  control:{showScreen:screen=>{panel=screen;},dismissScreen:screen=>{assert.equal(screen,panel);dismissed++;screen.dispose?.();},setOverlay:()=>{},setStatus:()=>{},refresh:()=>{
   if(panel&&!submitted&&plainText(panel.render(100,30).join("\n")).includes("claude.com")){submitted=true;panel.paste?.("abc#state");panel.key("",{name:"return"});}
  }},
 });
 assert.equal(result.code,0);assert.equal(result.cancelled,false);assert.equal(dismissed,1);assert.equal(submitted,true);
});

test("cancelling the panel terminates only its login process and settles once",async t=>{
 const launch=claudeLoginLaunch([process.execPath,"-e","console.log('READY_PID:'+process.pid);setInterval(()=>{},1000)"]);if(!launch){t.skip("System PTY unavailable");return;}
 let panel:TerminalScreen|undefined,child:ReturnType<typeof spawn>|undefined,dismissed=0,pid=0;
 let ready!:()=>void;const started=new Promise<void>(resolve=>{ready=resolve;});
 const pending=runClaudeLogin({command:["claude","auth","login"],env:process.env,theme,
  control:{showScreen:screen=>{panel=screen;},dismissScreen:()=>{dismissed++;},setOverlay:()=>{},setStatus:()=>{}},
  spawnProcess:()=>{
   const proc=child=spawn(launch.command,launch.args,{stdio:["pipe","pipe","pipe"],detached:process.platform!=="win32"}) as import("node:child_process").ChildProcessWithoutNullStreams;
   proc.stdout.on("data",chunk=>{const match=/READY_PID:(\d+)/.exec(chunk.toString());if(match){pid=Number(match[1]);ready();}});
   return proc;
  },
 });
 const closed=new Promise<void>(resolve=>child!.once("close",()=>resolve()));
 await started;
 panel!.key("",{name:"escape"});const result=await pending;
 assert.equal(result.cancelled,true);assert.equal(dismissed,1);
 await Promise.race([closed,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error("Login process survived cancellation")),3000);timer.unref();})]);
 const alive=()=>{
  if(process.platform==="linux")try{return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`,"utf8"));}catch{return false;}
  try{process.kill(pid,0);return true;}catch{return false;}
 };
 for(let tries=0;tries<60&&alive();tries++)await new Promise(done=>setTimeout(done,50));
 assert.equal(alive(),false);
});


test("a rejected code can be retried in the same official login session",()=>{
 const f=fixture();f.screen.ingest("stdout",url+"\nPaste code here if prompted > ");
 f.screen.paste("invalid");f.screen.key("",{name:"return"});
 f.screen.ingest("stdout","Invalid code. Please make sure the full code was copied.\nPaste code here if prompted > ");
 assert.match(plainText(f.screen.render(80,30).join("\n")),/non accettato|not accepted/);
 f.screen.paste("valid-code#state");f.screen.key("",{name:"return"});assert.deepEqual(f.submitted,["invalid","valid-code#state"]);
});
