import { existsSync } from "node:fs";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { terminateChildProcess } from "../core/background.js";
import { openUrl } from "../providers/open-browser.js";
import { copyText } from "./clipboard-text.js";
import { ClaudeLoginScreen } from "./claude-login-screen.js";
import type { TuiTheme } from "./branding.js";
import type { TerminalScreen } from "./terminal-screen.js";

export function claudeLoginLaunch(command:readonly string[],platform=process.platform):{command:string;args:readonly string[]}|undefined {
  const script=["/usr/bin/script","/bin/script"].find(path=>existsSync(path));
  if(!script||!command.length)return;
  if(platform==="linux") {
    const quote=(value:string)=>"'"+value.replace(/'/g,"'\\''")+"'";
    return {command:script,args:["-q","-e","-c","stty -echo; exec "+command.map(quote).join(" "),"/dev/null"]};
  }
  if(platform==="darwin")return {command:script,args:["-q","/dev/null",...command]};
  return;
}

interface LoginControl {
  showScreen(screen:TerminalScreen):void;
  dismissScreen(screen:TerminalScreen):void;
  refresh?():void;
  setOverlay(lines:string[]|null):void;
  setStatus(label:string|null):void;
}
interface Options {
  readonly env:NodeJS.ProcessEnv;
  readonly control:LoginControl;
  readonly theme:TuiTheme;
  readonly command:readonly string[];
  readonly spawnProcess?:()=>ChildProcessWithoutNullStreams;
  readonly open?:(url:string)=>Promise<boolean>;
  readonly copy?:(url:string)=>Promise<boolean>;
}
export interface ClaudeLoginResult {readonly code:number;readonly cancelled:boolean}

export function runClaudeLogin(options:Options):Promise<ClaudeLoginResult> {
  const {control,env}=options;
  return new Promise(resolve=>{
    let child:ChildProcessWithoutNullStreams|undefined,finished=false;
    const finish=(code:number,cancelled=false)=>{
      if(finished)return;finished=true;screen.complete();control.dismissScreen(screen);resolve({code,cancelled});
    };
    const cancel=()=>{if(finished)return;if(child)terminateChildProcess(child,process.platform!=="win32");finish(-1,true);};
    const screen=new ClaudeLoginScreen(()=>options.theme,{
      refresh:()=>control.refresh?.(),cancel,
      submit:code=>{if(finished||!child||child.stdin.destroyed||!child.stdin.writable)return false;try {child.stdin.write(code+"\n");return true;} catch {return false;}},
      open:options.open??(async url=>(await openUrl(url,{print:()=>{}})).opened),
      copy:options.copy??(url=>copyText(url,undefined,process.platform,env)),
    });
    control.setOverlay(null);control.setStatus(null);control.showScreen(screen);
    try {
      const launch=claudeLoginLaunch(options.command);
      if(!options.spawnProcess&&!launch) {finish(-1);return;}
      child=options.spawnProcess?options.spawnProcess():spawn(launch!.command,launch!.args,{
        env:{...env,NO_COLOR:"1",FORCE_COLOR:"0",TERM:"dumb"},stdio:["pipe","pipe","pipe"],windowsHide:true,shell:false,detached:process.platform!=="win32",
      });
      child.stdout.setEncoding("utf8");child.stderr.setEncoding("utf8");
      child.stdout.on("data",(text:string)=>screen.ingest("stdout",text));
      child.stderr.on("data",(text:string)=>screen.ingest("stderr",text));
      child.stdin.on("error",()=>{if(child)terminateChildProcess(child,process.platform!=="win32");finish(-1);});
      child.once("error",()=>finish(-1));child.once("close",code=>finish(code??-1));
    } catch {finish(-1);}
  });
}
