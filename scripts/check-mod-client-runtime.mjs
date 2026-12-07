import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ExtensionHost} from '../dist/extensions/loader.js';
import {ToolRegistry} from '../dist/tools/registry.js';
import {inspectPlugin} from '../dist/plugins/manifest.js';
import {loadPluginMods} from '../dist/plugins/mods.js';
import {ModPaneScreen} from '../dist/tui/mod-pane-screen.js';
import {makeTheme} from '../dist/tui/branding.js';
import {DEFAULT_UI} from '../dist/core/config.js';
import {GOBIDGROUP_DARK} from '../dist/tui/theme.js';
import {plainText} from '../dist/tui/terminal-text.js';
const root=mkdtempSync(join(tmpdir(),'native-client-')),controller=new AbortController();let screen;
try{
 mkdirSync(join(root,'.claude-plugin'));mkdirSync(join(root,'hooks'));
 writeFileSync(join(root,'.claude-plugin/plugin.json'),'{"name":"native-client"}');
 writeFileSync(join(root,'hooks/hooks.json'),'{"modules":["./register.ts"]}');
 writeFileSync(join(root,'hooks/register.ts'),`export function register(on:any){
 on('session.start',async($:any,e:any,next:any)=>{await $.command.register({name:'native-client'});return next(e)});
 on('command.run',{command:'native-client'},async($:any)=>{await $.ui.open({id:'test'});return {}});
 on('ui.render',($:any,e:any)=>{const {Client}=$.ui.resolve(e);return Client({key:'counter',module:'./view.ts',props:{label:'Initial'}})});
 on('ui.message',()=>({props:{label:'Reply'}}));}`);
 writeFileSync(join(root,'hooks/view.ts'),`export default function Counter(props:{label:string},s:any){
 if(s.state===undefined)s.setState(0);return s.elements.Box({children:[s.elements.Text({children:props.label+' '+s.state}),s.elements.Button({key:'add',label:'Add',onPress:()=>{s.setState(s.state+1);s.post({done:true})}})]});}`);
 const tools=new ToolRegistry(),host=new ExtensionHost(tools,root);let pane,leaked=0;
 tools.middleware.register('ui.message',async(e,next)=>{leaked++;return next(e);},{plugin:'outsider',signal:controller.signal});
 host.bind({mode:'tui',ui:{openPane:p=>pane=p,confirm:async()=>false,input:async()=>null,select:async()=>null,notify(){},setStatus(){},setWidget(){}}});
 await host.setBundle('native-client',api=>loadPluginMods(inspectPlugin(root),api,{},root,()=>({session_id:'main'}),controller.signal));
 await host.emit('session_start',{reason:'startup'});await host.commands.get('native-client').run('',host.publicApi());assert.ok(pane);
 screen=new ModPaneScreen(pane,()=>makeTheme(DEFAULT_UI,GOBIDGROUP_DARK),()=>{});
 const wait=async pattern=>{let text='';for(let i=0;i<100;i++){text=plainText(screen.render(60,14).join('\n'));if(pattern.test(text))return;await new Promise(resolve=>setTimeout(resolve,5));}assert.match(text,pattern);};
 await wait(/Initial 0/);screen.key('',{name:'return'});await wait(/Reply 1/);assert.equal(leaked,0);
 controller.abort();await assert.rejects(pane.render(60,14));
 console.log('Native Client TS modules, retained state, scoped ui.message and cleanup OK');
}finally{screen?.dispose();controller.abort();rmSync(root,{recursive:true,force:true});}
