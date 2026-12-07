import {readFileSync} from 'node:fs';
import {dirname,relative,resolve} from 'node:path';
import {pluginFiles,pluginPath} from './paths.js';
import {modSourceTokens,type SourceToken} from './mod-source-tokens.js';

function staticPaths(tokens:readonly SourceToken[]):(token:SourceToken|undefined)=>SourceToken|undefined{
 const definitions=new Map<string,SourceToken|undefined>(),duplicates=new Set<string>();
 for(let i=0;i<tokens.length-2;i++){
  if(tokens[i]?.literal||tokens[i]?.text!=='const')continue;
  const name=tokens[i+1];if(!name||name.literal||!/^[$A-Za-z_][$\w]*$/.test(name.text))continue;
  if(definitions.has(name.text))duplicates.add(name.text);
  const value=tokens[i+3],end=tokens[i+4];
  definitions.set(name.text,tokens[i+2]?.text==='='&&(!end||end.text===';')?value:undefined);
 }
 return token=>{
  const visited=new Set<string>();let value=token;
  while(value&&!value.literal){
   if(visited.size>=32||visited.has(value.text)||duplicates.has(value.text))return;
   visited.add(value.text);value=definitions.get(value.text);
  }
  return value;
 };
}

export function inspectClientModules(root:string):ReadonlyMap<string,string>{
 const modules=new Map<string,string>();let bytes=0;
 const declare=(file:string,value:SourceToken|undefined)=>{
  if(!value?.literal||value.escaped||!value.text.startsWith('./')||!/\.(?:mjs|js|ts|tsx|jsx)$/.test(value.text))throw new Error('Client.module richiede un percorso letterale ./file.js o ./file.ts: '+relative(root,file));
  const target=relative(root,resolve(dirname(file),value.text)),path=pluginPath(root,target);
  if(!pluginFiles(root,target,()=>true).includes(path))throw new Error('Modulo Client mancante: '+target);
  if(modules.has(value.text)&&modules.get(value.text)!==target)throw new Error('Percorso Client ambiguo fra moduli: '+value.text);
  modules.set(value.text,target);
 };
 for(const file of pluginFiles(root,'.',file=>/\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/.test(file))){
  const source=readFileSync(file,'utf8');bytes+=Buffer.byteLength(source);
  if(bytes>4*1024*1024)throw new Error('Troppo codice per validare i moduli Client');
  const tokens=modSourceTokens(source),pathValue=staticPaths(tokens);
  for(let i=0;i<tokens.length;i++){
   if(tokens[i]?.text!=='Client'||tokens[i]?.literal)continue;
   const jsx=tokens[i-1]?.text==='<';
   if(!jsx&&(tokens[i+1]?.text!=='('||tokens[i+2]?.text!=='{'))continue;
   let depth=jsx?0:1,found=false;
   for(let j=i+(jsx?1:3);j<tokens.length;j++){
    const token=tokens[j]!;
    if(jsx&&token.text==='>'&&!depth||!jsx&&token.text==='}'&&depth===1)break;
    if(token.text==='module'&&depth===(jsx?0:1)&&tokens[j+1]?.text===(jsx?'=':':')){
     const wrapped=jsx&&tokens[j+2]?.text==='{' ,value=tokens[j+(wrapped?3:2)];
     const end=tokens[j+(wrapped?4:3)]?.text;
     if(wrapped?end!=='}':!jsx&&end!==','&&end!=='}')throw new Error('Espressione Client.module non statica: '+relative(root,file));
     declare(file,pathValue(value));found=true;
    }
    if(!token.literal&&['{','[','('].includes(token.text))depth++;
    if(!token.literal&&['}',']',')'].includes(token.text))depth--;
   }
   if(!found)throw new Error('Client richiede module letterale: '+relative(root,file));
  }
 }
 return modules;
}
