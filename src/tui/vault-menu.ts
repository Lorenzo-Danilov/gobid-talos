import { basename } from "node:path";
import { ProjectVault, vaultName } from "../core/project-vault.js";
import { describeVaultSource, type VaultEntry } from "../core/vault-env-links.js";
import type { TuiTheme } from "./branding.js";
import type { InputControl } from "./repl.js";
import { selectOption } from "./selector.js";
import { oneLine } from "./terminal-text.js";
import { tr } from "./i18n.js";

export interface VaultMenuOptions {
  readonly cwd:string;
  readonly env:NodeJS.ProcessEnv;
  readonly theme:TuiTheme;
  readonly signal:AbortSignal;
  readonly terminalColumns:()=>number;
  readonly ctl:Pick<InputControl,"pause"|"resume"|"write"|"setOverlay"|"promptInput">;
}

export function vaultEntryDetail(entry:VaultEntry|undefined,cwd:string):string {
  if(entry?.category!=="env")return tr("Valore protetto · aggiorna, elimina o scopri come usarlo","Protected value · update, delete or learn how to use it");
  const source=describeVaultSource(entry.source,cwd);
  if(!source)return tr("Variabile env · copia fissa, valore nascosto","Env variable · fixed copy, value hidden");
  return entry.live
    ?tr("Variabile env · collegata a {source}, sempre aggiornata","Env variable · linked to {source}, always up to date",{source})
    :tr("Variabile env · {source} non fornisce un valore: si usa l'ultima copia","Env variable · {source} provides no value: the last copy is used",{source});
}

export async function showVaultMenu(opts:VaultMenuOptions,choose=selectOption):Promise<void> {
  const store=new ProjectVault(opts.cwd,opts.env), project=oneLine(basename(opts.cwd));
  const common={ctl:opts.ctl,theme:opts.theme,signal:opts.signal,terminalColumns:opts.terminalColumns,
    mouse:true,wide:true,commandList:true,striped:true,coloredRows:true,fullHeight:true,labelRatio:.4};
  let notice="";
  const message=async(title:string,detail:string)=>{
    await choose({...common,title,initialDetails:true,messageView:true,options:[{label:"",detail,value:"close"}]});
  };
  const edit=async(existing?:string):Promise<void>=>{
    let name=existing??"",error="",value="";
    const title=tr("Vault · {project}","Vault · {project}",{project});
    if(!existing) while(!opts.signal.aborted) {
      const input=await opts.ctl.promptInput(tr("Nome del segreto, non la password","Secret name, not the password"),{
        panelTitle:title+" · "+tr("1/3 · Nome","1/3 · Name"),signal:opts.signal,initialValue:name,maxLength:128,
        placeholder:"SISTER_PASSWORD",hint:error||tr("Esempi: SISTER_PASSWORD, DATABASE_PASSWORD o API_TOKEN. Il valore si inserisce nel passaggio successivo.","Examples: SISTER_PASSWORD, DATABASE_PASSWORD or API_TOKEN. Enter the value in the next step."),
      });
      if(input===null||opts.signal.aborted)return;
      name=input.trim();
      try {vaultName(name);break;} catch {name="";error=tr("Qui serve un nome come SISTER_PASSWORD: lettere, numeri e underscore. La password, anche con simboli, va nel passaggio 2.","Enter a name such as SISTER_PASSWORD here: letters, numbers and underscores. The password, including symbols, goes in step 2.");}
    }
    error="";
    try {
      while(!opts.signal.aborted) {
        value="";
        const input=await opts.ctl.promptInput(tr("Password o valore di {name}","Password or value for {name}",{name}),{
          panelTitle:title+" · "+tr("2/3 · Valore protetto","2/3 · Protected value"),signal:opts.signal,secret:true,maxLength:65536,
          placeholder:tr("Il valore resta nascosto","The value stays hidden"),
          hint:error||tr("Incolla qui password, token o altro valore. Simboli e spazi sono ammessi; il contenuto resta nascosto.","Paste a password, token or other value here. Symbols and spaces are allowed; the content stays hidden."),
        });
        if(input===null||opts.signal.aborted)return;
        if(!input||input.includes("\0")||Buffer.byteLength(input)>65536) {error=tr("Inserisci un valore non vuoto, senza byte NUL e fino a 64 KiB.","Enter a non-empty value without NUL bytes, up to 64 KiB.");continue;}
        value=input;
        const replacing=store.names().includes(name);
        const confirmed=await choose({...common,title:title+" · "+tr("3/3 · Conferma","3/3 · Confirm"),
          hint:tr("{name} · solo per il progetto {project} · valore nascosto","{name} · only for project {project} · value hidden",{name,project}),
          options:[
            {label:replacing?tr("Sostituisci il valore","Replace the value"):tr("Salva nel vault","Save to vault"),detail:replacing
              ?tr("Aggiorna {name}. I prossimi comandi useranno il nuovo valore.","Update {name}. Future commands will use the new value.",{name})
              :tr("Talos potrà usarla nei comandi o inserirla in un .env senza leggerne il valore.","Talos can use it in commands or put it in a .env without reading its value."),value:"save",tone:"action" as const},
            {label:tr("Modifica il valore","Edit the value"),detail:tr("Torna al campo protetto prima di salvare","Return to the protected field before saving"),value:"edit"},
            {label:tr("Annulla","Cancel"),detail:tr("Non salvare questa modifica","Do not save this change"),value:"cancel"},
          ]});
        if(!confirmed||confirmed.value==="cancel"||opts.signal.aborted)return;
        if(confirmed.value==="edit"){value="";error="";continue;}
        store.set(name,value);
        notice=tr("{name} salvata. Puoi chiedere all’agente di usarla per nome.","{name} saved. You can ask the agent to use it by name.",{name});
        return;
      }
    } finally {value="";}
  };
  while(!opts.signal.aborted) {
    let names:string[];
    let entries=new Map<string,VaultEntry>();
    try {names=store.names();entries=new Map(store.entries().map(entry=>[entry.name,entry]));} catch {
      await message(tr("Vault non disponibile","Vault unavailable"),tr("Non è possibile aprire l’archivio privato di questo progetto. Controlla i permessi locali e riprova.","The private store for this project could not be opened. Check local permissions and retry."));return;
    }
    const picked=await choose({...common,title:`Vault · ${project}`,filterable:true,
      searchPlaceholder:tr("Cerca un segreto","Search secrets"),
      hint:notice||(names.length?tr("Password, credenziali e altri valori del progetto. I contenuti restano nascosti.","Project passwords, credentials and other values. Contents stay hidden."):tr("Salva password, token o qualsiasi valore. Scegli Aggiungi segreto per iniziare.","Store passwords, tokens or any value. Choose Add secret to start.")),
      options:[
        {key:"add",label:tr("[ Aggiungi segreto ]","[ Add secret ]"),detail:tr("Password, API key, token o altri valori · 3 passaggi guidati","Passwords, API keys, tokens or other values · 3 guided steps"),value:"\0add",alwaysVisible:true,tone:"action" as const},
        ...names.map(name=>({key:name,label:name,detail:vaultEntryDetail(entries.get(name),opts.cwd),value:name})),
        {key:"help",label:tr("Come funziona","How it works"),detail:tr("Usa le variabili nei comandi e nei file .env senza incollarle in chat","Use variables in commands and .env files without pasting them into chat"),value:"\0help",alwaysVisible:true},
      ]});
    if(!picked||opts.signal.aborted)return;
    notice="";
    try {
      if(picked.value==="\0add"){await edit();continue;}
      if(picked.value==="\0help"){
        await message(tr("Vault · Come funziona","Vault · How it works"),tr("1. Aggiungi una variabile e incolla il valore nel campo protetto.\n2. Chiedi all’agente di usare il nome della variabile nei comandi o nel .env.\n3. Il valore resta nascosto alla chat.\n\nLe variabili appartengono solo a questo progetto e restano sul tuo dispositivo, fuori dal repository. Un file .env esportato contiene invece i valori reali: non condividerlo.","1. Add a variable and paste its value into the protected field.\n2. Ask the agent to use the variable name in commands or in .env.\n3. The value stays hidden from chat.\n\nVariables belong only to this project and stay on your device, outside the repository. An exported .env file contains the real values: do not share it."));continue;
      }
      const name=picked.value;
      const action=await choose({...common,title:`Vault · ${name}`,hint:tr("Progetto {project} · il valore non viene mai mostrato","Project {project} · the value is never displayed",{project}),options:[
        {label:tr("Aggiorna valore","Update value"),detail:tr("Inserisci un nuovo valore nel campo protetto","Enter a new value in the protected field"),value:"update",tone:"action" as const},
        {label:tr("Come usarla con Talos","How to use it with Talos"),detail:tr("Esempi per comandi e file .env, senza mostrare il valore","Examples for commands and .env files without showing the value"),value:"usage"},
        {label:tr("Elimina variabile","Delete variable"),detail:tr("Rimuovi {name} dal vault di questo progetto","Remove {name} from this project's vault",{name}),value:"delete",tone:"error" as const},
      ]});
      if(!action||opts.signal.aborted)continue;
      if(action.value==="update")await edit(name);
      else if(action.value==="usage")await message(`Vault · ${name}`,tr('Puoi chiedere:\n\n«Usa {name} del vault per eseguire il comando»\n«Inserisci {name} del vault nel file .env»\n\nTalos risolve il riferimento senza mostrare il valore alla chat.', 'You can ask:\n\n“Use {name} from the vault to run the command”\n“Put {name} from the vault in the .env file”\n\nTalos resolves the reference without showing the value to chat.',{name}));
      else {
        const confirm=await choose({...common,title:tr("Elimina {name}?","Delete {name}?",{name}),hint:tr("La variabile sarà rimossa solo dal vault. I file .env già esportati restano invariati.","The variable will be removed only from the vault. Previously exported .env files stay unchanged."),options:[
          {label:tr("Mantieni variabile","Keep variable"),detail:tr("Torna al vault senza modifiche","Return to the vault without changes"),value:false},
          {label:tr("Elimina dal vault","Delete from vault"),detail:name,value:true,tone:"error" as const},
        ]});
        if(confirm?.value&&!opts.signal.aborted){store.delete(name);notice=tr("{name} eliminata dal vault.","{name} deleted from the vault.",{name});}
      }
    } catch {
      await message(tr("Modifica non salvata","Change not saved"),tr("Il vault non ha potuto completare l’operazione. Controlla i permessi dell’archivio e riprova; il valore non è stato inviato alla chat.","The vault could not complete the operation. Check storage permissions and retry; the value was not sent to chat."));
    }
  }
}
