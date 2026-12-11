import type {TerminalImage} from "./terminal-graphics.js";
import type { ExtensionPane } from "../extensions/types.js";
import type { ModUiChild, ModUiElement } from "../plugins/mod-ui-tree.js";
import type { TerminalScreen, ScreenKey, ScreenPointer } from "./terminal-screen.js";
import type { TuiTheme } from "./branding.js";
import { renderModPaneBody, type ModPaneControl } from "./mod-pane-render.js";
import { fitLine, padLine, plainText } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { openUrl } from "../providers/open-browser.js";

export class ModPaneScreen implements TerminalScreen {
  private imageFrames:readonly TerminalImage[]=[];
  graphics():readonly TerminalImage[]{return this.imageFrames;}
  private tree: ModUiChild = null;
  private controls: readonly ModPaneControl[] = [];
  private focus = "";
  private hover = "";
  private clientFocus = "";
  private clientCapture = "";
  private clientHover = "";
  private offset = 0;
  private width = 0;
  private height = 0;
  private dirty = true; private rendering = false; private disposed = false; private error = "";
  private renderState:{isWorking?:boolean;isFocused?:boolean;view?:{agentId?:string}}={};
  private visibleRows=0;
  setRenderState(state:typeof this.renderState):void{if(JSON.stringify(state)!==JSON.stringify(this.renderState)){this.renderState=state;this.dirty=true;}}
  private actions: Promise<void> = Promise.resolve();
  private readonly drafts = new Map<string, { supplied: unknown; text: string }>();
  private readonly unsubscribe: () => void;
  constructor(private readonly pane: ExtensionPane, private readonly theme: () => TuiTheme, private readonly refresh: () => void,
    private readonly openLink: (url: string) => Promise<void> = async url => { if (!(await openUrl(url, { print: () => {} })).opened) throw new Error("Impossibile aprire il collegamento: " + url); },
    private readonly onClose: () => void = () => {}, private readonly inline=false) {
    this.unsubscribe = pane.subscribe(() => { this.dirty = true; this.refresh(); });
    pane.signal.addEventListener("abort", this.onAbort, { once: true });
    this.releaseDriver = pane.bindDriver?.({ focus: key => this.focusControl(key), scroll: to => this.scrollTo(to) }) ?? (() => {});
  }
  private readonly releaseDriver: () => void;
  focusControl(key: string): boolean {
    if (this.disposed) return false;
    const control = this.controls.find(control => control.key === key && control.kind !== "ClientRegion" && control.kind !== "Image");
    if (!control || control.props.disabled) return false;
    this.focus = key;
    this.revealRow(control.y);
    return true;
  }
  scrollTo(to: "start" | "end" | { key: string }): boolean {
    if (this.disposed) return false;
    if (to === "start") this.offset = 0;
    else if (to === "end") this.offset = Number.MAX_SAFE_INTEGER;
    else {
      const control = this.controls.find(control => control.key === to.key);
      if (!control) return false;
      this.revealRow(control.y);
      return true;
    }
    this.dirty = true; this.refresh();
    void this.pane.invoke("scroll", "", this.offset).catch(error => { this.error = plainText(String(error)); this.refresh(); });
    return true;
  }
  private revealRow(row: number): void {
    const page = Math.max(1, this.height - (this.inline ? 1 : 6));
    if (row < this.offset) this.offset = row;
    else if (row >= this.offset + page) this.offset = Math.max(0, row - page + 1);
    this.dirty = true; this.refresh();
  }
  private readonly onAbort = () => { this.dispose(); this.onClose(); this.refresh(); };
  dispose(): void { if (this.disposed) return; this.disposed = true; this.releaseDriver();this.imageFrames=[]; this.unsubscribe(); this.pane.signal.removeEventListener("abort", this.onAbort); this.pane.close(); }
  private request(): void {
    if (!this.dirty || this.rendering || this.disposed) return;
    this.dirty = false; this.rendering = true;
    void this.pane.render(this.width, this.height,{...this.renderState,scroll:this.offset}).then(tree => { if (!this.disposed) { this.tree = tree as ModUiChild; this.error = ""; } })
      .catch(error => { this.error = plainText(String(error)); }).finally(() => { this.rendering = false; if (!this.disposed) this.refresh(); });
  }
  private invoke(control: ModPaneControl, event: "press" | "input" | "select", value?: unknown): void {
    if (this.disposed || control.props.disabled) return;
    let callback = event === "press" && (control.kind === "Input" || control.kind === "Select" && control.props.onSubmit !== undefined) ? control.props.onSubmit : control.props[event === "press" ? "onPress" : event === "input" ? "onInput" : "onSelect"] ?? (event === "input" ? control.props.onChange : undefined);
    if (control.kind === "Link" && event === "press" && callback === undefined) callback = async () => {
      const url = new URL(String(control.props.href));
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Collegamento mod non consentito");
      await this.openLink(url.href);
    };
    this.actions = this.actions.then(() => this.pane.invoke(event, control.key, event === "press" && control.kind === "Button" ? { surface: "terminal" } : value, callback))
      .then(() => { this.dirty = true; }).catch(error => { this.error = plainText(String(error)); }).finally(() => this.refresh());
  }
  get capturesPointer():boolean{return !!this.clientCapture&&!this.disposed;}
  releaseClientFocus():boolean{const active=!!this.clientFocus;this.clientFocus="";return active;}
  key(text: string, key: ScreenKey): "close" | void {
    this.pane.keyEvent?.({ key: key.name ?? text, ...(key.ctrl ? { ctrl: true } : {}), ...(key.shift ? { shift: true } : {}), ...(key.meta ? { meta: true } : {}) });
    if(this.clientFocus&&key.name==='escape'){this.clientFocus='';return;}
    if(this.clientFocus&&!(key.ctrl&&key.name==='c')){
      const client=this.controls.find(control=>control.key===this.clientFocus&&control.kind==='ClientRegion');
      if(!client){this.clientFocus='';return;}
      if(typeof client.props.onClientKey==='function'&&client.props.onClientKey({key:key.name??text,...(key.ctrl?{ctrl:true}:{}),...(key.shift?{shift:true}:{}),...(key.meta?{meta:true}:{})})!==false)return;
    }
    if (key.name === "escape" || key.ctrl && key.name === "c") {
      if (this.pane.requestClose && !this.disposed) {
        this.actions = this.actions.then(() => this.pane.requestClose!()).then(() => {}).catch(error => { this.error = plainText(String(error)); }).finally(() => this.refresh());
        return;
      }
      this.dispose(); return "close";
    }
    if (this.disposed) return;
    const controls = this.controls.filter(control => !control.props.disabled&&control.kind!=="ClientRegion"), index = controls.findIndex(control => control.key === this.focus);
    if (key.name === "tab" || key.name === "up" || key.name === "down") {
      const delta = key.name === "up" || key.shift ? -1 : 1;
      const next = controls[(Math.max(0, index) + delta + controls.length) % controls.length];
      if (next) { this.focus = next.key; this.offset = Math.max(0, Math.min(this.offset, next.y)); if (next.y >= this.offset + this.height - (this.inline?1:6)) this.offset = Math.max(0, next.y - this.height + (this.inline?2:7));
        void this.pane.invoke("focus", next.key).catch(error => { this.error = plainText(String(error)); this.refresh(); }); }
      return;
    }
    if (key.name === "pagedown" || key.name === "pageup") { this.scroll(key.name === "pagedown" ? this.height - (this.inline?1:6) : 6 - this.height); return; }
    const selected = controls.find(control => control.key === this.focus);
    const hotkey = controls.find(control => control.props.hotkey === text && selected?.kind !== "Input");
    if (hotkey) { this.focus = hotkey.key; this.invoke(hotkey, "press"); return; }
    if (!selected) return;
    if (selected.kind === "Input") {
      const current = this.drafts.get(selected.key)?.text ?? String(selected.props.value ?? "");
      const type = (value: string) => { const previous = this.drafts.get(selected.key); this.drafts.set(selected.key, { supplied: previous ? previous.supplied : selected.props.value, text: value }); this.invoke(selected, "input", value); };
      if (key.name === "backspace") type(Array.from(current).slice(0, -1).join(""));
      else if (key.name === "return") this.invoke(selected, "press", current);
      else if (text && !key.ctrl && !key.meta && !/[\x00-\x1f\x7f]/.test(text)) type(current + text);
    } else if (selected.kind === "Select" && key.name === "return" && typeof selected.props.onSubmit === "function") {
      this.invoke(selected, "press", selected.props.value);
    } else if (selected.kind === "Select" && ["left", "right", "return"].includes(key.name ?? "")) {
      const choices = selected.props.options as readonly { value?: unknown }[], i = choices.findIndex(option => (option.value ?? option) === selected.props.value);
      const next = choices[(Math.max(0, i) + (key.name === "left" ? choices.length - 1 : 1)) % choices.length];
      if (next !== undefined) this.invoke(selected, "select", next.value ?? next);
    } else if (key.name === "return" || text === " ") this.invoke(selected, "press");
  }
  paste(text: string): void { const control = this.controls.find(control => control.key === this.focus); if (control?.kind === "Input") { const previous = this.drafts.get(control.key), value = (previous?.text ?? String(control.props.value ?? "")) + plainText(text).slice(0, 64000); this.drafts.set(control.key, { supplied: previous ? previous.supplied : control.props.value, text: value }); this.invoke(control, "input", value); } }
  scroll(delta: number): void { this.dirty=true; this.offset = Math.max(0, this.offset + delta); if (!this.disposed) void this.pane.invoke("scroll", "", this.offset).catch(error => { this.error = plainText(String(error)); this.refresh(); }); }
  private pointerVisible(x:number,y:number):boolean {
    const top=this.inline?1:4,rows=this.inline?this.visibleRows:Math.max(1,this.height-6);
    return x>=2&&x<this.width+2&&y>=top&&y<top+rows;
  }
  pointer(x: number, y: number, press: boolean): boolean {
    const hit = this.controls.find(control => this.pointerVisible(x,y)&&control.kind!=="ClientRegion"&& x >= control.x + 2 && x < control.x + 2 + control.width && y === control.y - this.offset + (this.inline?1:4) && (!this.inline || y<=this.visibleRows));
    const changed = this.hover !== (hit?.key ?? ""); this.hover = hit?.key ?? "";
    if (press && hit) { this.focus = hit.key; if (hit.kind === "Button" || hit.kind === "Link") this.invoke(hit, "press"); return true; }
    return changed;
  }
  pointerEvent(x:number,y:number,event:ScreenPointer):boolean {
    if(this.disposed)return false;
    const top=this.inline?1:4;
    const regions=this.controls.filter(control=>control.kind==='ClientRegion');
    const hit=regions.find(control=>this.pointerVisible(x,y)&&x>=control.x+2&&x<control.x+2+control.width&&y>=control.y-this.offset+top&&y<control.y-this.offset+top+control.height&&(!this.inline||y<=this.visibleRows));
    const send=(control:ModPaneControl,type:string)=>{if(typeof control.props.onClientPointer==='function'){const {button,...modifiers}=event;control.props.onClientPointer({...modifiers,...(['enter','leave'].includes(type)?{}:button?{button}:{}),type,x:x-control.x-2+(control.clipOffsetX??0),y:y-control.y+this.offset-top+(control.clipOffsetY??0)});}};
    if(!this.clientCapture&&this.clientHover!==(hit?.key??'')){
      const previous=regions.find(control=>control.key===this.clientHover);if(previous)send(previous,'leave');
      if(hit)send(hit,'enter');this.clientHover=hit?.key??'';
    }
    const region=regions.find(control=>control.key===this.clientCapture)??hit;
    if(region){send(region,event.type);if(event.type==='down'){this.clientCapture=region.key;this.clientFocus=region.key;}if(event.type==='up')this.clientCapture='';}
    if(!region&&event.type==='down')this.clientFocus='';
    const changed=event.type==='up'?false:this.pointer(x,y,event.type==='down');
    return changed||!!region;
  }
  render(columns: number, rows: number): readonly string[] {
    const width = Math.max(1, columns - 2), height = Math.max(1, rows);
    if (width !== this.width || height !== this.height) { this.width = width; this.height = height; this.dirty = true; }
    this.imageFrames=[];this.request(); const t = this.theme(); let body: readonly string[] = [];
    let visited = 0;
    const inputs = (child: ModUiChild, depth = 0): ModUiChild => {
      if (++visited > 1000 || depth > 20) throw new Error("Albero UI mod oltre i limiti");
      if (Array.isArray(child)) return child.map(value => inputs(value, depth + 1));
      if (!child || typeof child !== "object") return child;
      const node = child as ModUiElement;
      if (node.type === "Input" && node.props.key !== undefined) {
        const key = String(node.props.key), previous = this.drafts.get(key);
        if (!previous || previous.supplied !== node.props.value) this.drafts.set(key, { supplied: node.props.value, text: String(node.props.value ?? "") });
        return { ...node, props: { ...node.props, value: this.drafts.get(key)!.text } };
      }
      return { ...node, props: { ...node.props, ...(node.props.children !== undefined ? { children: inputs(node.props.children as ModUiChild, depth + 1) } : {}) } };
    };
    try { const rendered = renderModPaneBody(inputs(this.tree), width, t, this.inline&&!this.renderState.isFocused?"":this.focus, this.hover,Math.max(1,height-(this.inline?0:6))); body = rendered.lines; this.controls = rendered.controls.filter(control=>control.kind!=='Image');
      const background=/\x1b\[48;2;(\d+);(\d+);(\d+)m/.exec(t.surface?.('')??'');
      const top=this.inline?0:3,page=this.inline?Math.max(1,height):Math.max(1,height-6);
      this.imageFrames=rendered.controls.filter(control=>control.kind==='Image').map(control=>({x:control.x+1,y:control.y-this.offset+top,columns:control.width,rows:control.height,
        imageColumns:Number(control.props.columns),imageRows:Number(control.props.rows),source:control.props.source as Record<string,unknown>,...(background?{background:background.slice(1).map(Number) as [number,number,number]}:{}),clipTop:top,clipBottom:top+page})); }
    catch (error) { this.error = plainText(String(error)); this.controls = [];this.imageFrames=[]; }
    if (!this.controls.some(control => control.key === this.focus)) this.focus = (this.controls.find(control => control.props.autoFocus && !control.props.disabled&&control.kind!=="ClientRegion") ?? this.controls.find(control => !control.props.disabled&&control.kind!=="ClientRegion"))?.key ?? "";
    const page = Math.max(1, height - 6),beforeOffset=this.offset; this.offset = Math.min(this.offset, Math.max(0, body.length - page));
    this.imageFrames=this.imageFrames.map(frame=>({...frame,y:frame.y+beforeOffset-this.offset}));
    if(this.inline){
      if(this.error){this.imageFrames=[];this.controls=[];this.visibleRows=1;return[t.red(fitLine(this.error,columns-1))];}
      const count=body.length>height?Math.max(1,height-1):height;
      const oldOffset=this.offset;this.offset=Math.min(this.offset,Math.max(0,body.length-count));
      this.imageFrames=this.imageFrames.map(frame=>({...frame,y:frame.y+oldOffset-this.offset,clipBottom:count}));this.visibleRows=Math.min(count,body.length-this.offset);
      const lines=body.slice(this.offset,this.offset+count).map(line=>" "+padLine(fitLine(line,width),width));
      if(body.length>height)lines.push(t.muted(fitLine(` ${this.offset+1}–${this.offset+this.visibleRows} / ${body.length} · Ctrl+X Tab`,columns-1)));
      return lines.slice(0,height);
    }
    const lines = [t.bold(this.pane.title), t.muted("─".repeat(width)), "", ...body.slice(this.offset, this.offset + page)];
    while (lines.length < height - 3) lines.push("");
    lines.push(t.muted("─".repeat(width)), this.error ? t.red(this.error) : t.muted(`${Math.min(body.length, this.offset + 1)}–${Math.min(body.length, this.offset + page)} / ${body.length}`), t.muted(tr("Tab / ↑↓ focus · Invio apri · ←→ scegli · Esc chiudi", "Tab / ↑↓ focus · Enter open · ←→ select · Esc close")));
    return lines.slice(0, height).map(line => " " + padLine(fitLine(line, width), width));
  }
}
