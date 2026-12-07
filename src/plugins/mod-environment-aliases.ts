import type { SourceToken } from './mod-source-tokens.js';

type Access = 'env' | 'get' | 'set';
const identifier = (token: SourceToken | undefined): token is SourceToken => !!token && !token.literal && /^[A-Za-z_$][\w$]*$/.test(token.text);
const accessTokens = (access: Access): SourceToken[] => ['$', '.', 'env', ...(access === 'env' ? [] : ['.', access])].map(text => ({ text }));

export function expandEnvironmentAliases(tokens: readonly SourceToken[]): readonly SourceToken[] {
 const aliases = new Map<string, Access>(), output: SourceToken[] = [];
 function expression(start: number, end: number): Access | undefined {
  const values = tokens.slice(start,end);
  const first = values[0]; if (!identifier(first)) return;
  let access = aliases.get(first.text), at = 1;
  if (!access && first.text === '$') {
   if (values[at]?.text === '.' && values[at+1]?.text === 'env') { access='env'; at+=2; }
   else if(values[at]?.text==='['&&values[at+1]?.literal&&!values[at+1]?.escaped&&values[at+1]?.text==='env'&&values[at+2]?.text===']'){access='env';at+=3;}
  }
  if(access==='env'&&at<values.length){
   let name:string|undefined;
   if(values[at]?.text==='.'&&!values[at+1]?.literal){name=values[at+1]?.text;at+=2;}
   else if(values[at]?.text==='['&&values[at+1]?.literal&&!values[at+1]?.escaped&&values[at+2]?.text===']'){name=values[at+1]?.text;at+=3;}
   if(name==='get'||name==='set')access=name;else return;
  }
  return at===values.length?access:undefined;
 }
 for(let index=0;index<tokens.length;index++){
  if(tokens[index]?.text==='const'&&!tokens[index]?.literal){
   let equal=index+2, bindings:{key:string;name:string}[]=[];
   if(tokens[index+1]?.text==='{'){
    let cursor=index+2,valid=true;
    while(cursor<tokens.length&&tokens[cursor]?.text!=='}'){
     const key=tokens[cursor++];if(!identifier(key)){valid=false;break;}
     let name=key;
     if(tokens[cursor]?.text===':'){cursor++;const renamed=tokens[cursor++];if(!identifier(renamed)){valid=false;break;}name=renamed;}
     bindings.push({key:key.text,name:name.text});
     if(tokens[cursor]?.text===',')cursor++;else if(tokens[cursor]?.text!=='}'){valid=false;break;}
    }
    equal=cursor+1;if(!valid)bindings=[];
   }else if(identifier(tokens[index+1]))bindings=[{key:'',name:tokens[index+1]!.text}];
   if(bindings.some(binding=>aliases.has(binding.name)))throw new Error('Alias env.get/set ambiguo: '+bindings.find(binding=>aliases.has(binding.name))!.name);
   if(bindings.length&&tokens[equal]?.text==='='){
    let end=equal+1;while(end<tokens.length&&tokens[end]?.text!==';')end++;
    if(end-equal<=16){
     const base=expression(equal+1,end);
     const root=tokens[equal+1]?.text==='$'&&end===equal+2;
     const resolved=bindings.map(binding=>({name:binding.name,access:binding.key===''?base:binding.key==='env'&&root?'env':base==='env'&&(binding.key==='get'||binding.key==='set')?binding.key:undefined}));
     if(resolved.every(binding=>binding.access!==undefined)){
      for(const binding of resolved){if(aliases.has(binding.name))throw new Error('Alias env.get/set ambiguo: '+binding.name);aliases.set(binding.name,binding.access as Access);}
      output.push({text:'environment-alias-declaration'});index=end;continue;
     }
    }
   }
  }
  const token=tokens[index]!;
  const access=!token.literal&&tokens[index-1]?.text!=='.'?aliases.get(token.text):undefined;
  if(access==='env'&&!['.','[','?'].includes(tokens[index+1]?.text??''))
   throw new Error('Alias env.get/set usato fuori da un accesso statico: '+token.text);
  output.push(...(access?accessTokens(access):[token]));
 }
 return output;
}
