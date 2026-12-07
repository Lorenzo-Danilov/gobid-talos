import type { TerminalScreen, ScreenKey } from "./terminal-screen.js";
import type { TuiTheme } from "./branding.js";
import { fitLine, padLine, plainText, wrapText } from "./terminal-text.js";
import { tr } from "./i18n.js";

export function claudeAuthorizationUrl(value:string):string|undefined {
  try {
    const url=new URL(value);
    if(url.protocol!=="https:"||url.username||url.password||url.port||!["claude.com","claude.ai","console.anthropic.com","platform.claude.com"].includes(url.hostname))return;
    if(!/\/(?:oauth\/authorize|authorize)$/.test(url.pathname))return;
    return url.href;
  } catch {return;}
}

interface Actions {
  readonly refresh:()=>void;
  readonly cancel:()=>void;
  readonly submit:(code:string)=>boolean;
  readonly open:(url:string)=>Promise<boolean>;
  readonly copy:(url:string)=>Promise<boolean>;
}

export class ClaudeLoginScreen implements TerminalScreen {
  private buffers={stdout:"",stderr:""};
  private prompts={stdout:0,stderr:0};
  private url?:string;
  private code="";
  private editing=false;
  private submitted=false;
  private closed=false;
  private notice="";
  constructor(private readonly theme:()=>TuiTheme,private readonly actions:Actions) {}
  ingest(stream:"stdout"|"stderr",chunk:string):void {
    if(this.closed)return;
    const text=this.buffers[stream]=(this.buffers[stream]+chunk).slice(-65536);
    const clean=plainText(text);
    for(const match of clean.matchAll(/https:\/\/[^\s<>"\x00-\x1f]+(?=[\s<>"\x00-\x1f])/g)) {
      const url=claudeAuthorizationUrl(match[0]);if(url)this.url=url;
    }
    const prompts=[...clean.matchAll(/paste\s+(?:the\s+)?code|enter\s+(?:the\s+)?(?:authorization\s+)?code/gi)].length;
    if(prompts>this.prompts[stream]) {
      if(this.submitted) {this.submitted=false;this.notice=tr("Codice non accettato. Incolla il codice completo e riprova.","Code not accepted. Paste the complete code and retry.");}
      this.editing=true;
    }
    this.prompts[stream]=prompts;
    this.actions.refresh();
  }
  render(width:number,height:number):readonly string[] {
    const t=this.theme(),outer=Math.max(1,Math.min(84,width-2)),inner=Math.max(1,outer-4);
    const rows:string[]=[];
    const add=(text:string)=>rows.push(` ${t.muted("│")} ${padLine(fitLine(text,inner),inner)} ${t.muted("│")}`);
    rows.push(" "+t.muted("╭"+"─".repeat(Math.max(0,outer-2))+"╮"));
    add(t.bold(t.accent("GOBIDGROUP TALOS")));add(t.bold(tr("Collega Claude Code","Connect Claude Code")));add("");
    for(const line of wrapText(tr("1. Completa l’accesso nel browser","1. Complete sign-in in your browser"),inner))add(line);
    if(this.url) {
      const label=fitLine(tr("Apri la pagina di accesso","Open the sign-in page")+" · "+new URL(this.url).hostname,inner);
      add(t.accent(`\x1b]8;;${this.url}\x1b\\${label}\x1b]8;;\x1b\\`));
      if(inner>=45)add(t.muted(tr("O apri browser · L copia il link completo","O open browser · L copy the full link")));
    } else add(t.muted(tr("Preparazione del collegamento…","Preparing the sign-in link…")));
    add("");
    for(const line of wrapText(tr("2. Incolla il codice, se richiesto","2. Paste the code, if requested"),inner))add(line);
    add(t.accent(`› ${this.code?"••••••••":this.submitted?tr("Codice inviato","Code submitted"):this.editing?"▏":tr("I inserisci codice","I enter code")}`));
    add("");
    const status=this.notice||(this.submitted?tr("Verifica dell’accesso in corso…","Verifying sign-in…"):tr("In attesa della conferma nel browser","Waiting for browser approval"));
    for(const line of wrapText(status,inner))add(t.muted(line));
    if(height>=19) {add("");for(const line of wrapText(tr("Accesso gestito dal CLI ufficiale. Il codice non viene salvato nella chat.","Sign-in is handled by the official CLI. The code is not saved in chat."),inner))add(t.muted(line));}
    add("");
    for(const line of wrapText(tr("Invio continua · Ctrl+O apri · Ctrl+L copia · Esc annulla","Enter continue · Ctrl+O open · Ctrl+L copy · Esc cancel"),inner))add(t.muted(line));
    rows.push(" "+t.muted("╰"+"─".repeat(Math.max(0,outer-2))+"╯"));
    return rows.slice(0,Math.max(1,height)).map(row=>fitLine(row,Math.max(1,width-1)));
  }
  key(text:string,key:ScreenKey):void {
    if(key.name==="escape"||key.ctrl&&key.name==="c") {this.actions.cancel();return;}
    if(key.ctrl&&(key.name==="o"||key.name==="l")) {void this.link(key.name==="l");return;}
    if(key.ctrl||key.meta)return;
    if(key.name==="up"||key.name==="down"||key.name==="left"||key.name==="right")return;
    if(key.name==="return"||key.name==="enter") {
      if(this.code&&!this.submitted) {
        if(this.actions.submit(this.code)) {this.code="";this.submitted=true;this.editing=false;this.notice="";}
        else this.notice=tr("Impossibile inviare il codice. Riprova l’accesso.","Could not submit the code. Retry sign-in.");
      } else if(!this.submitted)void this.link(false);
      return;
    }
    if(!this.editing) {
      if(text.toLowerCase()==="o"||text.toLowerCase()==="l") {void this.link(text.toLowerCase()==="l");return;}
      if(text.toLowerCase()==="i") {this.editing=true;return;}
    }
    if(key.name==="backspace") {this.code=this.code.slice(0,-1);return;}
    if(this.editing&&!this.submitted)this.paste(text);
  }
  paste(text:string):void {
    if(this.closed||this.submitted)return;
    const code=text.trim();
    if(!code)return;
    if(!/^[A-Za-z0-9._~+\/=\#%\-]+$/.test(code)||this.code.length+code.length>8192) {this.notice=tr("Incolla soltanto il codice di autorizzazione.","Paste only the authorization code.");return;}
    this.editing=true;this.code+=code;this.notice="";
  }
  private async link(copy:boolean):Promise<void> {
    if(!this.url||this.closed)return;
    try {
      const ok=await(copy?this.actions.copy(this.url):this.actions.open(this.url));
      if(this.closed)return;
      this.notice=ok?(copy?tr("Link copiato","Link copied"):tr("Browser aperto","Browser opened")):tr("Usa il link cliccabile o copialo con Ctrl+L.","Use the clickable link or copy it with Ctrl+L.");
    } catch {if(!this.closed)this.notice=tr("Impossibile aprire o copiare il link.","Could not open or copy the link.");}
    this.actions.refresh();
  }
  complete():void {this.closed=true;this.code="";this.buffers={stdout:"",stderr:""};this.url=undefined;}
  dispose():void {if(!this.closed){this.complete();this.actions.cancel();}}
  scroll():void {}
}
