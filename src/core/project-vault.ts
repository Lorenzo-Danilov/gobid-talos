import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { projectStateDir } from "./env-paths.js";
import { liveSourceValue, parseVaultMeta, type VaultEntry, type VaultEntryMeta, type VaultSource } from "./vault-env-links.js";

export interface VaultImportItem { readonly name: string; readonly value: string; readonly source?: VaultSource }

export function vaultName(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(value) || ["__proto__","constructor","prototype"].includes(value)) throw new Error("Nome variabile non valido: usa lettere, numeri e underscore.");
  return value;
}

export class ProjectVault {
  readonly directory: string;
  private readonly inProject: boolean;
  private readonly env: NodeJS.ProcessEnv;
  constructor(cwd: string, env: NodeJS.ProcessEnv = process.env) {
    this.env = env;
    this.directory = join(projectStateDir(cwd, env), "vault");
    const rel = relative(resolve(cwd), this.directory);
    this.inProject = !rel || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\"));
  }
  private path(name: string): string { return join(this.directory, name); }
  private check(path: string): void {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) throw new Error("Archivio vault non sicuro.");
    if (process.platform !== "win32" && (stat.mode & 0o077)) throw new Error("Permessi vault troppo aperti; richiesti 0700 per la cartella e 0600 per i file.");
  }
  private key(create = false): Buffer {
    if (this.inProject) throw new Error("Configura TALOS_CONFIG_DIR fuori dal repository prima di usare il vault.");
    if (create) mkdirSync(this.directory, {recursive:true,mode:0o700});
    this.check(this.directory);
    const path = this.path("master.key");
    if (create && !existsSync(path)) {
      try { writeFileSync(path, randomBytes(32), {flag:"wx",mode:0o600}); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    }
    this.check(path);
    const key = readFileSync(path);
    if (key.length !== 32) throw new Error("Chiave del vault non valida.");
    return key;
  }
  private read(): Record<string,string> {
    if (!existsSync(this.directory)) return {};
    this.check(this.directory);
    if (!existsSync(this.path("values.json"))) return {};
    try {
      this.check(this.path("values.json"));
      const stored = JSON.parse(readFileSync(this.path("values.json"), "utf8"));
      if (stored.version !== 1) throw new Error();
      const decipher = createDecipheriv("aes-256-gcm", this.key(), Buffer.from(stored.iv,"base64"));
      decipher.setAAD(Buffer.from(this.directory));
      decipher.setAuthTag(Buffer.from(stored.tag,"base64"));
      const values: unknown = JSON.parse(Buffer.concat([decipher.update(Buffer.from(stored.data,"base64")),decipher.final()]).toString("utf8"));
      if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error();
      for (const [name,value] of Object.entries(values)) { vaultName(name); if (typeof value !== "string" || !value || value.includes("\0")) throw new Error(); }
      return values as Record<string,string>;
    } catch { throw new Error("Vault non disponibile o danneggiato. Nessun valore è stato esposto."); }
  }
  private readMeta(): Record<string,VaultEntryMeta> {
    const path = this.path("entries.json");
    if (!existsSync(this.directory) || !existsSync(path)) return Object.create(null);
    try { this.check(path); return parseVaultMeta(JSON.parse(readFileSync(path,"utf8")), vaultName); }
    catch { return Object.create(null); }
  }
  private saveMeta(meta: Record<string,VaultEntryMeta>): void {
    const temporary = this.path(`entries-${randomBytes(8).toString("hex")}.tmp`);
    try {
      writeFileSync(temporary,JSON.stringify({version:1,entries:meta}),{flag:"wx",mode:0o600});
      renameSync(temporary,this.path("entries.json"));
      if (process.platform !== "win32") chmodSync(this.path("entries.json"),0o600);
    } finally { if(existsSync(temporary)) unlinkSync(temporary); }
  }
  private current(): Record<string,string> {
    const stored = this.read(), meta = this.readMeta(), result: Record<string,string> = Object.assign(Object.create(null), stored);
    for (const [name,entry] of Object.entries(meta)) {
      if (!entry.source || !Object.hasOwn(stored,name)) continue;
      const live = liveSourceValue(entry.source,this.env);
      if (live !== undefined) result[name] = live;
    }
    return result;
  }
  names(): string[] { return Object.keys(this.read()).sort(); }
  entries(): VaultEntry[] {
    const meta = this.readMeta();
    return this.names().map(name => {
      const entry = meta[name];
      const live = entry?.source ? liveSourceValue(entry.source,this.env) !== undefined : false;
      return {name,category:entry?.category ?? "secret",...(entry?.source ? {source:entry.source} : {}),live};
    });
  }
  importEntries(items: readonly VaultImportItem[]): void {
    for (const item of items) { vaultName(item.name); if (!item.value || item.value.includes("\0") || Buffer.byteLength(item.value) > 65536) throw new Error(`Valore di ${item.name} vuoto, non valido o oltre 64 KiB.`); }
    this.mutate((values,meta) => {
      for (const item of items) {
        if (!Object.hasOwn(values,item.name) && Object.keys(values).length >= 100) throw new Error("Il vault supporta al massimo 100 variabili.");
        values[item.name] = item.value;
        meta[item.name] = {category:"env",...(item.source ? {source:item.source} : {})};
      }
    });
  }
  resolve(bindings: unknown): Record<string,string> {
    const references=vaultReferences(bindings);
    const stored = this.current(), result: Record<string,string> = Object.create(null);
    for (const [target,name] of Object.entries(references)) {
      if (!Object.hasOwn(stored,name)) throw new Error(`Variabile ${name} assente nel vault del progetto. Aggiungila con /voult.`);
      result[target] = stored[name]!;
    }
    return result;
  }
  set(name: string, value: string): void {
    vaultName(name);
    if (!value || value.includes("\0") || Buffer.byteLength(value) > 65536) throw new Error("Valore vuoto, non valido o oltre 64 KiB.");
    this.mutate((values,meta) => {if (!Object.hasOwn(values,name) && Object.keys(values).length >= 100) throw new Error("Il vault supporta al massimo 100 variabili."); values[name] = value; delete meta[name];});
  }
  delete(name: string): void { vaultName(name); this.mutate((values,meta) => {delete values[name]; delete meta[name];}); }
  private mutate(change:(values:Record<string,string>,meta:Record<string,VaultEntryMeta>)=>void):void {
    this.key(true);
    const lock=this.path("write.lock");
    try {mkdirSync(lock,{mode:0o700});} catch {throw new Error("Vault occupato: riprova tra un momento.");}
    try {
      const values=this.read(), meta=this.readMeta(), before=JSON.stringify(meta);
      change(values,meta);
      this.save(values);
      if (JSON.stringify(meta) !== before) this.saveMeta(meta);
    }
    finally {rmdirSync(lock);}
  }
  private save(values: Record<string,string>): void {
    const key = this.key(true), iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm",key,iv);
    cipher.setAAD(Buffer.from(this.directory));
    const data = Buffer.concat([cipher.update(JSON.stringify(values),"utf8"),cipher.final()]);
    const temporary = this.path(`values-${randomBytes(8).toString("hex")}.tmp`);
    try {
      writeFileSync(temporary,JSON.stringify({version:1,iv:iv.toString("base64"),tag:cipher.getAuthTag().toString("base64"),data:data.toString("base64")}),{flag:"wx",mode:0o600});
      renameSync(temporary,this.path("values.json"));
      if (process.platform !== "win32") chmodSync(this.path("values.json"),0o600);
    } finally { if(existsSync(temporary)) unlinkSync(temporary); }
  }
  redactions(): readonly string[] { return [...new Set([...Object.values(this.read()), ...Object.values(this.current())])]; }
}

export function vaultReferences(bindings: unknown): Record<string,string> {
  if (!bindings || typeof bindings !== "object" || Array.isArray(bindings) || !Object.keys(bindings).length || Object.keys(bindings).length > 100) throw new Error("vault_env deve essere una mappa VARIABILE: NOME_NEL_VAULT (da 1 a 100).");
  const result:Record<string,string>=Object.create(null);
  for (const [target,name] of Object.entries(bindings)) result[vaultName(target)]=vaultName(name);
  return result;
}

export const VAULT_ENV_SCHEMA = {type:"object",additionalProperties:{type:"string"},description:"VARIABILE_AMBIENTE: NOME_NEL_VAULT, solo riferimenti e mai valori; vault_list per i nomi, vault_request per un valore nuovo."} as const;

const ENCODED_SECRET_MIN = 8;

function encodedForms(value: string): string[] {
  const bytes = Buffer.from(value), hex = bytes.toString("hex");
  const embedded = [0, 1, 2].map(shift => Buffer.concat([Buffer.alloc(shift), bytes]).toString("base64")
    .slice(Math.ceil(shift * 8 / 6), Math.floor((shift + bytes.length) * 8 / 6)));
  const forms = [...embedded, hex, hex.toUpperCase()].filter(form => form.length >= ENCODED_SECRET_MIN);
  return [bytes.toString("base64"), ...forms, ...forms.map(form => form.replaceAll("+", "-").replaceAll("/", "_"))];
}

export function vaultRedactions(values: readonly string[]): string[] {
  return [...new Set(values.flatMap(value => [value, JSON.stringify(value).slice(1,-1), encodeURIComponent(value), ...encodedForms(value)]))].filter(Boolean).sort((a,b)=>b.length-a.length);
}
export function maskVault(text: string, values: readonly string[]): string {
  for (const value of vaultRedactions(values)) text = text.split(value).join("<vault:redacted>");
  return text;
}

const PARTIAL_SECRET_MIN = 3;

export class VaultOutputFilter {
  private pending = "";
  private readonly values: readonly string[];
  private readonly candidates = new Map<string, readonly string[]>();
  private readonly cover: (matched: string) => string;
  constructor(values: readonly string[], cover: (matched: string) => string = () => "<vault:redacted>") {
    this.cover = cover;
    this.values = vaultRedactions(values);
    for (const value of this.values) this.candidates.set(value[0]!, [...this.candidates.get(value[0]!) ?? [],value]);
  }
  push(text: string, final = false): string {
    if (!this.values.length) return text;
    this.pending += text;
    let output = "", index = 0;
    while (index < this.pending.length) {
      const candidates = this.candidates.get(this.pending[index]!);
      if (!candidates) {
        let end = index + 1;
        while (end < this.pending.length && !this.candidates.has(this.pending[end]!)) end++;
        output += this.pending.slice(index, end); index = end; continue;
      }
      const remaining = this.pending.slice(index);
      if (candidates.some(value=>value.length>remaining.length && value.startsWith(remaining))) {
        if (final) { output += remaining.length < PARTIAL_SECRET_MIN ? remaining : this.cover(remaining); index = this.pending.length; }
        break;
      }
      const full = candidates.find(value=>remaining.startsWith(value));
      if (full) {
        let end = index + full.length, hold = false;
        for (let at = index + 1; at < end; at++) {
          const rest = this.pending.slice(at);
          for (const value of this.candidates.get(rest[0]!) ?? []) {
            if (rest.startsWith(value)) { if (at + value.length > end) end = at + value.length; }
            else if (value.length > rest.length && value.startsWith(rest)) hold = true;
          }
        }
        if (hold) {
          if (final) { output += this.cover(this.pending.slice(index)); index = this.pending.length; }
          break;
        }
        output += this.cover(this.pending.slice(index, end)); index = end; continue;
      }
      output += this.pending[index++];
    }
    this.pending = this.pending.slice(index);
    return output;
  }
}

export function vaultDotenv(text: string, values: Readonly<Record<string,string>>): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const remaining = new Set(Object.keys(values));
  const rows = text ? text.replace(/\r?\n$/, "").split(/\r?\n/) : [];
  const result: string[] = [];
  for (let index=0;index<rows.length;index++) {
    const row=rows[index]!;
    const assignment=/^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*([\s\S]*)$/.exec(row);
    const name=assignment?.[1], first=assignment?.[2]?.[0];
    const block=[row];
    if (first === '"' || first === "'" || first === "`") {
      let body=assignment![2]!.slice(1), closed=false;
      while (!closed) {
        for(let position=0;position<body.length;position++) {
          if(body[position] === "\\" && first === '"') {position++;continue;}
          if(body[position] === first) {closed=true;break;}
        }
        if(closed) break;
        if(++index>=rows.length) throw new Error("File .env con una stringa non chiusa: nessuna modifica applicata.");
        body=rows[index]!;block.push(body);
      }
    }
    if (!name || !Object.hasOwn(values,name)) { result.push(...block); continue; }
    if (remaining.delete(name)) result.push(`${name}=${JSON.stringify(values[name])}`);
  }
  for (const name of remaining) result.push(`${name}=${JSON.stringify(values[name])}`);
  return result.join(eol) + eol;
}

export function vaultProcessBindings(values: Record<string,string>): Record<string,string> {
  for (const name of Object.keys(values)) if (/^(?:TALOS_|LD_|DYLD_)|^(?:NODE_OPTIONS|NODE_PATH|BASH_ENV|ENV|PATH|SHELL|HOME|USERPROFILE|COMSPEC|PATHEXT|SYSTEMROOT|PYTHONPATH|PYTHONHOME|RUBYOPT|PERL5OPT|ZDOTDIR|SHELLOPTS|BASHOPTS)$/i.test(name)) throw new Error(`La variabile ${name} controlla il runtime: scegli un nome applicativo per vault_env.`);
  return values;
}
