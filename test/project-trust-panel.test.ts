import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeTheme} from '../src/tui/branding.js';
import {DEFAULT_UI} from '../src/core/config.js';
import {GOBIDGROUP_DARK} from '../src/tui/theme.js';
import {renderProjectTrustPanel} from '../src/tui/project-trust-panel.js';
import {promptProjectTrust} from '../src/tui/project-trust-prompt.js';
import {selectOption,renderSelector} from '../src/tui/selector.js';
import {CliCancelled} from '../src/core/cli-cancelled.js';
import {getLanguage,setLanguage} from '../src/tui/i18n.js';
import {plainText,terminalWidth} from '../src/tui/terminal-text.js';

const theme=makeTheme(DEFAULT_UI,GOBIDGROUP_DARK);
const options=[{value:false,label:'Continua senza risorse locali',detail:'Le risorse non vengono caricate.'},{value:true,label:'Mi fido di questo progetto',detail:'Carica le risorse locali.'}];
test('trust panel has Talos branding, source paths, a highlighted decision and bounded responsive rows',()=>{
 const original=getLanguage();setLanguage('it');
 try {
  for(const columns of [32,48,80,120])for(const rows of [12,24,40]) {
   const lines=renderProjectTrustPanel({cwd:'/home/user/progetti/company-os',resources:['.talos/extensions','.talos/hooks.json'],index:0,columns,rows,theme,options});
   const text=plainText(lines.join('\n'));
   assert.ok(lines.length<rows,`${columns}x${rows}`);assert.ok(lines.every(line=>terminalWidth(line)<columns));
   assert.match(text,/GOBIDGROUP TALOS/);assert.match(text,/Fiducia nel progetto/);assert.match(text,/Esc/);
   assert.match(text,columns<48?/Non caricare/:/Continua senza risorse locali/);
   assert.match(text,columns<48?/Mi fido/:/Mi fido di questo progetto/);
   if(rows>=24)assert.match(text,/\.talos\/extensions/);
   assert.doesNotMatch(text,/\[y\/N\]|\[38;|\[0m/);
  }
 }finally{setLanguage(original);}
});
test('trust panel preserves navigation for many resources and strips terminal control codes from paths',()=>{
 const resources=Array.from({length:30},(_,i)=>`.talos/resource-${i}`);
 const lines=renderSelector({title:'Trust',projectTrust:{cwd:'safe\x1b[2J\nproject',resources},options,index:1,columns:40,rows:18,pageSize:2,theme});
 const text=plainText(lines.join('\n'));assert.match(text,/safe project/);assert.ok(lines.every(line=>!line.includes('\x1b[2J')));
 assert.match(text,/30|altre|more/);assert.match(text,/Esc/);assert.ok(lines.length<18);
});
test('startup trust requires an explicit positive choice and cancellation never becomes a saved denial',async t=>{
 const cwd=mkdtempSync(join(tmpdir(),'talos-trust-ui-'));t.after(()=>rmSync(cwd,{recursive:true,force:true}));
 const original=getLanguage();t.after(()=>setLanguage(original));
 const input={cwd,resources:['.talos/extensions'],env:{TALOS_NO_GLOBAL_CONFIG:'1',TALOS_CONFIG_DIR:join(cwd,'config'),TALOS_LANGUAGE:'en'}};
 let calls=0;
 const choose=(async opts=>{calls++;assert.equal(opts.current,false);assert.equal(opts.mouse,false);assert.equal(opts.projectTrust?.cwd,cwd);return opts.options[0];}) as typeof selectOption;
 assert.equal(await promptProjectTrust(input,choose,false),false);assert.equal(calls,0);
 assert.equal(await promptProjectTrust(input,choose,true),false);assert.equal(calls,1);
 assert.equal(await promptProjectTrust(input,(async opts=>opts.options[1]) as typeof selectOption,true),true);
 await assert.rejects(promptProjectTrust(input,(async()=>null) as typeof selectOption,true),CliCancelled);
});
test('pre-trust appearance uses global theme preferences rather than project theme overrides',async t=>{
 const cwd=mkdtempSync(join(tmpdir(),'talos-trust-theme-'));t.after(()=>rmSync(cwd,{recursive:true,force:true}));
 const original=getLanguage();t.after(()=>setLanguage(original));
 mkdirSync(join(cwd,'config'));mkdirSync(join(cwd,'.talos'));
 writeFileSync(join(cwd,'config/config.json'),JSON.stringify({ui:{theme:'gobidgroup-dark'}}));
 writeFileSync(join(cwd,'.talos/settings.json'),JSON.stringify({ui:{theme:'gobidgroup-light'}}));
 const input={cwd,resources:['.talos/settings.json'],env:{TALOS_CONFIG_DIR:join(cwd,'config'),TALOS_LANGUAGE:'en'}};
 await promptProjectTrust(input,(async opts=>{assert.equal(opts.theme.selected('selection'),theme.selected('selection'));return opts.options[0];}) as typeof selectOption,true);
});
