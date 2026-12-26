import {tr} from './i18n.js';
import {fileLabel} from './file-label.js';
import {oneLine,plainText} from './terminal-text.js';

export type PreparedScriptKind='command'|'program';
const ALIASES:Readonly<Record<string,string>>={'process.run':'bash','process.observe':'process_monitor','files.read':'read_file','files.search':'grep','files.find':'glob','files.write':'write_file','files.edit':'edit_file','web.fetch':'web_fetch','web.search':'web_search','program.run':'run_program'};
const COMMAND_TOOLS:ReadonlySet<string>=new Set(['bash','process_run','process_spawn','exec_command']);
const toolName=(tool:string):string=>{const raw=tool.replace(/^(?:functions|tools)\./,'');return ALIASES[raw]??raw;};

export function preparedScriptKind(tool:string):PreparedScriptKind|undefined {
  const name=toolName(tool);
  return COMMAND_TOOLS.has(name)?'command':name==='run_program'?'program':undefined;
}

export function generationActivity(tool:string,path?:string):string {
  const name=toolName(tool);
  let label:string,showPath=false;
  if(['write_file','edit_file','image_generate','apply_patch'].includes(name)){label=tr('Prepara file','Preparing file');showPath=true;}
  else if(COMMAND_TOOLS.has(name))label=tr('Prepara comando','Preparing command');
  else if(name==='run_program')label=tr('Prepara programma','Preparing program');
  else if(['read_file','file_stat','file_activity'].includes(name)){label=tr('Prepara lettura','Preparing read');showPath=true;}
  else if(name==='list_dir'){label=tr('Prepara elenco file','Preparing file listing');showPath=true;}
  else if(['grep','glob','recall','tool_search','skill_search','web_search'].includes(name))label=tr('Prepara ricerca','Preparing search');
  else if(name==='web_fetch'||name==='browser_open'||name==='browser_read')label=tr('Prepara navigazione','Preparing browsing');
  else if(name.startsWith('browser_'))label=tr('Prepara azione browser','Preparing browser action');
  else if(name.startsWith('computer_'))label=tr('Prepara azione desktop','Preparing desktop action');
  else if(name.startsWith('memory_'))label=tr('Prepara memoria','Preparing memory operation');
  else if(['agent','team_engage','kingdoms_warm'].includes(name))label=tr('Prepara delega','Preparing delegation');
  else if(['team_say','send_message','kingdom_send'].includes(name))label=tr('Prepara messaggio','Preparing message');
  else if(name==='ask_user')label=tr('Prepara domanda','Preparing question');
  else if(name==='code_map')label=tr('Prepara code map','Preparing code map');
  else if(name==='architecture_map')label=tr('Prepara analisi progetto','Preparing project analysis');
  else if(['execute','resolve','tool_invoke'].includes(name))label=tr('Prepara strumenti','Preparing tools');
  else label=tr('Prepara {tool}','Preparing {tool}',{tool:oneLine(plainText(name)).slice(0,60)||tr('operazione','operation')});
  const target=showPath&&path?oneLine(plainText(fileLabel(path))).replace(/\\/g,'/').split('/').slice(-2).join('/').slice(-160):'';
  return label+(target?' · '+target:'');
}
