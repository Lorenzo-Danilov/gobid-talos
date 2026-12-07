export function clientData(value:unknown):unknown{
 let count=0,characters=0;const seen=new Set<object>();
 const copy=(value:unknown,depth:number):unknown=>{
  if(++count>20000||depth>32)throw new Error('Dati Client oltre i limiti');
  if(value===null||typeof value==='boolean')return value;
  if(typeof value==='number'&&Number.isFinite(value))return value;
  if(typeof value==='string'){characters+=value.length;if(characters>100000)throw new Error('Testo Client oltre i limiti');return value;}
  if(!value||typeof value!=='object'||seen.has(value)||!Array.isArray(value)&&![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new Error('Client richiede dati JSON');
  seen.add(value);
  try{return Object.freeze(Array.isArray(value)?value.map(item=>copy(item,depth+1)):Object.fromEntries(Object.entries(value).map(([key,item])=>{characters+=key.length;if(characters>100000)throw new Error('Testo Client oltre i limiti');return[key,copy(item,depth+1)];})));}
  finally{seen.delete(value);}
 };
 return copy(value,0);
}
