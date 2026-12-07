import type {ModelCatalog,CatalogModel} from '../providers/model-catalog.js';

export interface ClassifierBudget {readonly catalog?:ModelCatalog;readonly inputTokens?:number;readonly outputTokens?:number}
function positiveBudget(value:number|undefined,fallback:number):number{
 return value!==undefined&&Number.isSafeInteger(value)&&value>0?value:fallback;
}
function fits(limit:number|undefined,needed:number):boolean{
 return limit===undefined||Number.isFinite(limit)&&limit>=0&&needed<=limit;
}
export function classifierCompatible(metadata:CatalogModel|undefined,budget:ClassifierBudget):boolean{
 if(!metadata)return true;
 if(/^(?:retired|disabled|unavailable)$/i.test(metadata.status??''))return false;
 if(metadata.inputModalities.length&&!metadata.inputModalities.includes('text')
  ||metadata.outputModalities.length&&!metadata.outputModalities.includes('text'))return false;
 const input=positiveBudget(budget.inputTokens,256),output=positiveBudget(budget.outputTokens,128);
 return fits(metadata.inputLimit,input)&&fits(metadata.outputLimit,output)&&fits(metadata.context,input+output);
}
export function pricedClassifierModel(provider:string,models:readonly string[],current:string,budget:ClassifierBudget):string|undefined{
 const catalog=budget.catalog;if(!catalog)return;
 const input=positiveBudget(budget.inputTokens,256),output=positiveBudget(budget.outputTokens,128);
 const family=catalog.get(provider+'/'+current)?.family;
 const priced=models.flatMap(model=>{
  const metadata=catalog.get(provider+'/'+model);if(!metadata||!classifierCompatible(metadata,budget)
   ||!metadata.inputModalities.includes('text')||!metadata.outputModalities.includes('text'))return [];
  const inCost=metadata.cost.input,outCost=metadata.cost.output;
  if(typeof inCost!=='number'||typeof outCost!=='number'||!Number.isFinite(inCost)||!Number.isFinite(outCost)||inCost<0||outCost<0)return [];
  const score=input*inCost+output*outCost;if(!Number.isFinite(score))return [];
  return [{model,score,deprecated:metadata.status?.toLowerCase()==='deprecated'?1:0,preview:/(?:preview|experimental|exp-)/i.test(model.split('/').at(-1)!)?1:0,
   structured:metadata.structuredOutput===true?0:1,reasoning:metadata.reasoning===false?0:1,family:family&&metadata.family===family?0:1}];
 });
 priced.sort((a,b)=>a.deprecated-b.deprecated||a.preview-b.preview||a.score-b.score||a.structured-b.structured||a.reasoning-b.reasoning||a.family-b.family
  ||b.model.localeCompare(a.model,'en',{numeric:true}));
 return priced[0]?.model;
}
