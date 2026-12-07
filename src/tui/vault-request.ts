import { basename } from "node:path";
import { ProjectVault, vaultName } from "../core/project-vault.js";
import type { ToolContext } from "../core/types.js";
import type { PanelInputOptions } from "./input-panel.js";
import { oneLine } from "./terminal-text.js";
import { tr } from "./i18n.js";

export async function requestVaultSecret(opts:{cwd:string;env:NodeJS.ProcessEnv;name?:string;reason?:string;signal:AbortSignal;alive?:()=>boolean;
  prompt:(label:string,options:PanelInputOptions)=>Promise<string|null>}):Promise<{status:"saved"|"cancelled";name?:string}> {
  const cancelled=()=>opts.signal.aborted||opts.alive?.()===false;
  const store=new ProjectVault(opts.cwd,opts.env),project=oneLine(basename(opts.cwd));
  let name=opts.name??"",error="",value="";
  if(cancelled())return {status:"cancelled"};
  while(!cancelled()) {
    const input=await opts.prompt(tr("Vault · {project} · 1/2 · Nome del segreto","Vault · {project} · 1/2 · Secret name",{project})+"\n"+
      (error||tr("Solo il nome, ad esempio SISTER_PASSWORD. Il valore va nel prossimo campo.","Name only, for example SISTER_PASSWORD. The value goes in the next field.")),
      {signal:opts.signal,initialValue:name,maxLength:128,placeholder:"SISTER_PASSWORD"});
    if(input===null||cancelled())return {status:"cancelled"};
    name=input.trim();try {vaultName(name);break;}catch {name="";error=tr("Usa lettere, numeri e underscore; qui non inserire la password.","Use letters, numbers and underscores; do not enter the password here.");}
  }
  try {
    while(!cancelled()) {
      const replacing=store.names().includes(name);
      const label=tr("Vault · {project} · 2/2 · Valore protetto di {name}","Vault · {project} · 2/2 · Protected value for {name}",{project,name})+"\n"+
        (opts.reason?oneLine(opts.reason).slice(0,160)+"\n":"")+
        (replacing?tr("Invio sostituisce il valore esistente · Esc annulla","Enter replaces the existing value · Esc cancel"):tr("Invio salva nel vault · Esc annulla · il valore non viene inviato all’agente","Enter saves to vault · Esc cancel · the value is not sent to the agent"));
      const input=await opts.prompt(label,{signal:opts.signal,secret:true,maxLength:65536,placeholder:tr("Incolla il valore: resterà nascosto","Paste the value: it will stay hidden")});
      if(input===null||cancelled())return {status:"cancelled"};
      value=input;
      if(!value||value.includes("\0")||Buffer.byteLength(value)>65536){value="";continue;}
      store.set(name,value);return {status:"saved",name};
    }
    return {status:"cancelled"};
  } finally {value="";}
}
