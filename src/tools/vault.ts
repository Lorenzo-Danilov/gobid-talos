import { randomBytes, randomInt } from "node:crypto";
import type { Tool } from "../core/types.js";
import { ProjectVault, vaultName } from "../core/project-vault.js";
import { publicVaultEntry } from "../core/vault-env-links.js";

export const vaultListTool: Tool = {
  name:"vault_list",
  description:"Elenca soltanto i nomi delle variabili nel vault del progetto, mai i valori, con categoria (secret o env) e, per le voci collegate, l'origine (file .env#CHIAVE o env:CHIAVE) e se l'origine oggi fornisce un valore. Per creare il vault env da un file .env o dall'ambiente usa vault_env_import. Per aggiungere un segreto mancante usa vault_request: apre il pannello privato all’utente, senza chiedere valori in chat. Per una password o un token nuovi che nessuno deve scegliere usa vault_generate. /voult (/vault) gestisce il vault. Usa bash vault_env:{VARIABILE:NOME_VAULT} per iniettarle nel processo senza inserirle nel comando, oppure write_file con path .env e vault_env per aggiornare il file senza esporre i valori. I permessi ordinari restano attivi.",
  schema:{type:"object",properties:{},additionalProperties:false},
  handler:async (_input,ctx)=> {
    const entries=new ProjectVault(ctx.cwd,ctx.env ?? process.env).entries().map(entry=>publicVaultEntry(entry,ctx.cwd));
    const names=entries.map(entry=>String(entry["name"]));
    return {output:JSON.stringify({names,entries}),structuredContent:{names,entries}};
  },
};


const LOWER="abcdefghijkmnopqrstuvwxyz",UPPER="ABCDEFGHJKLMNPQRSTUVWXYZ",DIGITS="23456789",SYMBOLS="-_.!@#%+=";
export const VAULT_GENERATE_KINDS=["password","passphrase-safe","token","hex"] as const;
type GenerateKind=typeof VAULT_GENERATE_KINDS[number];
const LIMITS:Record<GenerateKind,{min:number;max:number;default:number}>={
  password:{min:12,max:128,default:24},"passphrase-safe":{min:12,max:128,default:32},token:{min:16,max:128,default:32},hex:{min:16,max:128,default:32},
};
const pick=(alphabet:string)=>alphabet[randomInt(alphabet.length)]!;
export function generateVaultValue(kind:GenerateKind,length:number):string{
  if(kind==="token")return randomBytes(length).toString("base64url");
  if(kind==="hex")return randomBytes(length).toString("hex");
  const classes=kind==="password"?[LOWER,UPPER,DIGITS,SYMBOLS]:[LOWER,UPPER,DIGITS];
  const all=classes.join("");
  const chars=[...classes.map(pick),...Array.from({length:length-classes.length},()=>pick(all))];
  for(let i=chars.length-1;i>0;i--){const j=randomInt(i+1);[chars[i],chars[j]]=[chars[j]!,chars[i]!];}
  return chars.join("");
}

export const vaultGenerateTool:Tool={
  name:"vault_generate",
  description:"Genera un valore casuale crittograficamente sicuro (password, token, chiave) e lo salva direttamente nel vault del progetto: il valore non passa mai dalla chat, dai comandi o dai log. Restituisce solo nome, tipo e lunghezza. kind: password (lettere, cifre e simboli, default 24 caratteri), passphrase-safe (solo lettere e cifre, per siti che rifiutano i simboli, default 32), token (byte casuali in base64url, length = byte, default 32), hex (byte in esadecimale, default 32). Un nome esistente si sostituisce solo con overwrite=true, dopo conferma. Poi usa vault_env in bash/write_file o vault_secret in computer_fill.",
  execution:"serial",
  schema:{type:"object",additionalProperties:false,required:["name"],properties:{
    name:{type:"string",pattern:"^[A-Za-z_][A-Za-z0-9_]{0,127}$",description:"Nome nel vault, es. APP_ADMIN_PASSWORD."},
    kind:{type:"string",enum:[...VAULT_GENERATE_KINDS],description:"Tipo di valore, default password."},
    length:{type:"integer",minimum:12,maximum:128,description:"Caratteri per password/passphrase-safe, byte per token/hex."},
    overwrite:{type:"boolean",description:"Sostituisce un valore esistente con lo stesso nome; il vecchio va perso."},
    reason:{type:"string",maxLength:160,description:"Breve scopo, mostrato nella conferma."},
  }},
  handler:async(input,ctx)=>{
    if(Object.keys(input).some(key=>!["name","kind","length","overwrite","reason"].includes(key)))throw new Error("vault_generate accetta solo name, kind, length, overwrite e reason.");
    const name=vaultName(input.name);
    const kind=(input.kind??"password") as GenerateKind;
    if(!VAULT_GENERATE_KINDS.includes(kind))throw new Error(`kind deve essere uno di: ${VAULT_GENERATE_KINDS.join(", ")}.`);
    const limit=LIMITS[kind],length=input.length===undefined?limit.default:Number(input.length);
    if(!Number.isInteger(length)||length<limit.min||length>limit.max)throw new Error(`length per ${kind} deve essere un intero tra ${limit.min} e ${limit.max}.`);
    if(input.reason!==undefined&&(typeof input.reason!=="string"||input.reason.length>160))throw new Error("reason deve essere un testo fino a 160 caratteri.");
    const vault=new ProjectVault(ctx.cwd,ctx.env??process.env);
    const exists=vault.names().includes(name);
    if(exists&&input.overwrite!==true)return {isError:true,output:JSON.stringify({status:"exists",name,message:"Il nome esiste gia nel vault: scegline un altro o passa overwrite=true."})};
    const detail=`${exists?"Sostituisci":"Crea"} ${name} nel vault con un valore casuale (${kind}, ${length}${kind==="token"||kind==="hex"?" byte":" caratteri"}).${exists?" Il valore attuale andra perso.":""}${input.reason?"\nScopo: "+String(input.reason):""}`;
    if(ctx.signal.aborted||!await ctx.confirm("vault_generate",detail,ctx.signal))return {isError:true,output:JSON.stringify({status:"cancelled"})};
    vault.set(name,generateVaultValue(kind,length));
    const metadata={status:exists?"replaced":"saved",name,kind,length};
    return {output:JSON.stringify(metadata),structuredContent:metadata};
  },
};

export const vaultRequestTool:Tool={
  name:"vault_request",
  description:"Richiede all’utente una password, API key, token o valore sensibile tramite un pannello privato in basso nella chat: nome e valore mascherato. Non passare mai il valore nella chiamata o chiederlo in chat con ask_user. Ricevi soltanto status e nome salvato; poi usa vault_env in bash/write_file. name è un nome suggerito facoltativo, reason spiega l’uso previsto. L’utente può annullare; l’annullamento non autorizza il lavoro dipendente. /voult gestisce il vault del progetto.",
  execution:"serial",
  schema:{type:"object",additionalProperties:false,properties:{name:{type:"string",pattern:"^[A-Za-z_][A-Za-z0-9_]{0,127}$",description:"Nome suggerito, es. SISTER_PASSWORD. Non è il valore segreto."},reason:{type:"string",maxLength:160,description:"Breve scopo della richiesta, senza segreti."}}},
  handler:async(input,ctx)=>{
    if(Object.keys(input).some(key=>!["name","reason"].includes(key)))throw new Error("vault_request accetta solo name e reason, mai un valore segreto.");
    const name=input.name===undefined?undefined:vaultName(input.name);
    if(input.reason!==undefined&&(typeof input.reason!=="string"||input.reason.length>160))throw new Error("reason deve essere un testo fino a 160 caratteri, senza segreti.");
    if(!ctx.requestVaultSecret)return {output:JSON.stringify({status:"unavailable",message:"Apri /voult per inserire il segreto privatamente. Non inviarlo in chat."}),structuredContent:{status:"unavailable"}};
    const result=ctx.signal.aborted?{status:"cancelled" as const}:await ctx.requestVaultSecret({name,reason:input.reason as string|undefined},ctx.signal);
    if(ctx.signal.aborted)return {output:JSON.stringify({status:"cancelled"}),structuredContent:{status:"cancelled"}};
    if(result.status!=="saved") {const status=result.status==="unavailable"?"unavailable":"cancelled";return {output:JSON.stringify({status}),structuredContent:{status}};}
    const savedName=vaultName(result.name);
    if(!new ProjectVault(ctx.cwd,ctx.env??process.env).names().includes(savedName))throw new Error("Il pannello non ha salvato il segreto nel vault di questo progetto.");
    const metadata={status:"saved",name:savedName};
    return {output:JSON.stringify(metadata),structuredContent:metadata};
  },
};
