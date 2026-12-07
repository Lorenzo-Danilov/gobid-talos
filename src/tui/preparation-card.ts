import type {GenerationProgress} from './generation-progress.js';
import {fitLine,oneLine,plainText} from './terminal-text.js';
import {tr} from './i18n.js';

export function preparationCard(progress:GenerationProgress|null|undefined,columns:number):readonly string[]{
  const files=progress?.active?progress.files:undefined;if(!files?.length)return [];
  const limit=4,width=Math.max(1,columns-1);
  const title=tr('File in preparazione · {count} individuati','Preparing files · {count} identified',{count:files.length});
  const remaining=files.length>limit?' · '+tr('+ {count} altri','+ {count} more',{count:files.length-limit}):'';
  return ['',fitLine('  '+title+remaining,width),...files.slice(0,limit).map(file=>fitLine('  - '+oneLine(plainText(file.path)).replace(/\\/g,'/').split('/').filter(Boolean).slice(-3).join('/'),width))];
}
