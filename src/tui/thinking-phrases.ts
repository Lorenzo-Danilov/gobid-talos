import type {GenerationProgress} from './generation-progress.js';
import {oneLine,plainText} from './terminal-text.js';

const standalone = [
  'Vibing','Computing','Contemplating','Cogitating','Pondering','Musing','Brainstorming','Percolating',
  'Ruminating','Ideating','Synthesizing','Daydreaming','Connecting the dots','Playing tennis with code',
  'Sparring with syntax','Dancing with algorithms','Brewing fresh ideas','Warming up the neurons',
  'Consulting the rubber duck','Taking logic for a walk','Playing chess with complexity',
  'Chasing a clever angle','Tuning the thought engine','Finding the missing piece',
  'Letting the ideas simmer','Giving the puzzle a spin','Making room for an insight',
  'Listening to the code','Looking around the corner','Reading between the branches',
  'Serving a little syntax','Cruising through the problem','Waiting for the light bulb',
  'Untying a conceptual knot','Putting the pieces together','Enjoying a brainwave',
  'Stretching the mental muscles','Humming in binary','Taking the scenic code route','Keeping the neurons busy',
] as const;
const actions = [
  'Exploring','Untangling','Mapping','Tracing','Tuning','Balancing','Polishing','Questioning',
  'Decoding','Connecting','Reframing','Sketching','Shuffling','Aligning','Navigating','Testing',
  'Weaving','Measuring','Comparing','Revisiting','Organizing','Refining','Interrogating','Following',
  'Sorting','Linking','Arranging','Scanning','Surfing','Sculpting','Juggling','Inspecting',
  'Rewiring','Simplifying','Calibrating','Surveying','Sharpening','Unpacking','Rethinking','Choreographing',
] as const;
const subjects = [
  'ideas','possibilities','code paths','syntax trees','mental models','logic puzzles','edge cases',
  'tiny details','design choices','hidden patterns','loose threads','data flows','abstractions',
  'tradeoffs','assumptions','moving parts','building blocks','thought bubbles','interfaces',
  'control flows','dependencies','event streams','state machines','algorithms','invariants',
  'connections','alternatives','constraints','hypotheses','feedback loops','corner cases',
  'execution paths','debugging clues','puzzle pieces','function boundaries','problem shapes',
  'test scenarios','implementation notes','architectural sketches','logical steps','little mysteries',
  'potential solutions','semantic layers','design patterns','causal chains','reasoning branches',
  'the next move','the bigger picture','the fine print',
] as const;
export const THINKING_PHRASES:readonly string[]=Object.freeze([
  ...standalone,...actions.flatMap(action=>subjects.map(subject=>action+' '+subject)),
]);
export const THINKING_DELAY_MS=12000;
export const THINKING_ROTATION_MS=6000;

export function isThinking(progress:GenerationProgress|null|undefined,label:string|null):boolean {
  if(progress?.phase==='reasoning')return progress.active;
  if(progress?.phase==='text'||progress?.phase==='tool'||progress&&!progress.active)return false;
  const text=oneLine(plainText(label??'')).trim();
  if(progress?.phase==='waiting')return /^(?:ragiono|thinking)(?:…|\.{3})$/i.test(text);
  return /^(?:ragiono|ragionamento in corso|thinking)(?:…|\.{3})?$/i.test(text);
}
const SPINNERS:readonly (readonly string[])[]=[
  ['·','✢','✳','✶','✻','✽','✻','✶','✳','✢'],
  ['⠋','⠙','⠹','⠸','⠼','⠴','⠦','⠧','⠇','⠏'],
  ['◐','◓','◑','◒'],
  ['◜','◝','◞','◟'],
  ['▖','▘','▝','▗'],
  ['∙','∘','○','◎','●','◎','○','∘'],
  ['←','↖','↑','↗','→','↘','↓','↙'],
  ['▁','▃','▅','▇','█','▇','▅','▃'],
];
export const WAITING_PHRASE_MS=3000;
export class WaitingPhrase {
  private readonly offset:number;
  private readonly step:number;
  constructor(random:()=>number=Math.random){
    this.offset=Math.floor(random()*THINKING_PHRASES.length);
    let step=1+2*Math.floor(random()*1000);if(step%5===0)step+=2;this.step=step;
  }
  at(now:number,frame:number):{text:string;glyph:string}{
    const index=(this.offset+this.step*Math.floor(now/WAITING_PHRASE_MS))%THINKING_PHRASES.length;
    const spinner=SPINNERS[index%SPINNERS.length]!;
    return {text:THINKING_PHRASES[index]!+'…',glyph:spinner[frame%spinner.length]!};
  }
}
export const WAITING_TOKENS=/^(?:Attesa token|Waiting for tokens?)(?:\s·\s(.+))?$/i;

export class ThinkingRotation {
  private startedAt:number|undefined;
  private consumed=0;
  private lastSlot=-1;
  private readonly offset:number;
  private readonly step:number;
  constructor(random:()=>number=Math.random){
    this.offset=Math.floor(random()*THINKING_PHRASES.length);
    let step=1+2*Math.floor(random()*1000);if(step%5===0)step+=2;this.step=step;
  }
  observe(thinking:boolean,now=Date.now()):void {
    if(thinking){this.startedAt??=now;return;}
    if(this.startedAt!==undefined)this.consumed+=this.lastSlot+1;
    this.startedAt=undefined;this.lastSlot=-1;
  }
  label(fallback:string,now=Date.now()):string {
    if(this.startedAt===undefined||now-this.startedAt<THINKING_DELAY_MS)return fallback;
    const slot=Math.floor((now-this.startedAt-THINKING_DELAY_MS)/THINKING_ROTATION_MS);
    this.lastSlot=Math.max(this.lastSlot,slot);
    return THINKING_PHRASES[(this.offset+this.step*(this.consumed+slot))%THINKING_PHRASES.length]!;
  }
}
