import type {TuiTheme} from "./branding.js";
import {tr} from "./i18n.js";
import {fitLine, oneLine, padLine, wrapText} from "./terminal-text.js";
import {themePanel, filledRow, ink} from "./panel-kit.js";

export interface ProjectTrustPanel {
  cwd: string; resources: readonly string[]; index: number; columns: number; rows: number;
  theme: TuiTheme; options: readonly {label: string; detail: string}[];
}

export const onlyInherited = (resources: readonly string[]): boolean => resources.length > 0 && resources.every(path => /^\.\.[\\/]/.test(path));

export function renderProjectTrustPanel(input: ProjectTrustPanel): string[] {
  const t=input.theme, p=themePanel(t), width=Math.max(8,Math.min(88,input.columns-3)), inner=width-4;
  const height=Math.max(1,input.rows-1), compact=height<17;
  const row=(text:string,fill=p.card)=>" "+filledRow("  "+padLine(text,inner)+"  ",width,fill,p.text);
  const inherited=onlyInherited(input.resources);
  const top=" "+filledRow("",width,p.header,p.text),bottom=" "+filledRow("",width,p.card,p.text);
  const heading=[row(ink(p.accent,"◆ ")+t.bold(ink(p.accent,"GOBIDGROUP TALOS")),p.header),
    row(t.bold(inherited?tr("Skill delle cartelle superiori","Skills from the folders above"):tr("Fiducia nel progetto","Project trust"))),
    ...wrapText(oneLine(input.cwd),inner,true).slice(0,compact?1:2).map(path=>row(t.muted(path)))];
  if(!compact)heading.push(row(""),...wrapText(inherited?tr(
    "Il repository ha delle skill fuori da questa cartella. Le skill danno istruzioni a Talos.",
    "The repository has skills outside this folder. Skills give Talos instructions."):tr(
    "Le estensioni e gli hook possono eseguire codice. Le altre risorse cambiano istruzioni e impostazioni.",
    "Extensions and hooks can run code. Other resources change instructions and settings."),inner,true).map(line=>row(t.silver(line))));
  const choices=input.options.flatMap((option,index)=>{
    const label=inner<38?(index===0?tr("Non caricare","Do not load"):inherited?tr("Usa queste skill","Use these skills"):tr("Mi fido","Trust project")):option.label;
    const marker=index===input.index?"› ":"  ";
    const text=fitLine(marker+label,inner);
    const selected=index===input.index;
    const lines=[row(selected?"\x1b[1m"+ink(p.text,text):ink(p.muted,text),selected?p.focus:p.card)];
    if(height>=24&&option.detail)lines.push(...wrapText(option.detail,Math.max(1,inner-2),true).slice(0,2).map(line=>row(t.muted("  "+line))));
    return lines;
  });
  const footer=wrapText(tr("↑↓ scegli · Invio conferma · Esc esci","↑↓ select · Enter confirm · Esc exit"),inner,true).map(line=>row(t.muted(line)));
  const persistence=!compact?[row(t.muted(inherited?tr("La scelta viene ricordata per queste cartelle.","This choice is remembered for these folders."):tr("La scelta viene ricordata per questo progetto.","This choice is remembered for this project.")))]:[];
  const remaining=height-heading.length-choices.length-footer.length-persistence.length-4;
  const resources:string[]=[];
  if(remaining>0){
    resources.push(row(ink(p.faint,t.bold(tr("RISORSE LOCALI","LOCAL RESOURCES")))));
    const capacity=Math.max(0,remaining-1), shown=input.resources.slice(0,capacity);
    for(const resource of shown)resources.push(row(t.accent("  "+oneLine(resource))));
    if(input.resources.length>shown.length&&resources.length>1)resources[resources.length-1]=row(t.muted(tr("… altre {count} risorse","… {count} more resources",{count:input.resources.length-shown.length+1})));
  }
  const lines=[top,...heading,...resources,row(""),...choices,...persistence,...footer,bottom];
  while(lines.length>height&&heading.length>2){heading.pop();lines.splice(1+heading.length,1);}
  return lines.slice(0,height).map(line=>fitLine(line,Math.max(1,input.columns-1)));
}
