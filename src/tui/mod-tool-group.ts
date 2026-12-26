import type {AgentEvent} from '../core/types.js';
import {COMPACT_ACTIVITY_TOOLS,TEAM_ACTIVITY_TOOLS,MEMORY_ACTIVITY_TOOLS,CODE_ACTIVITY_TOOLS,discoveryCorrection} from './tool-activity.js';

export interface ToolGroupSite {component:'ToolGroup';requestId:string;props:Record<string,unknown>}
export class ModToolGroup {
  private serial=0;
  private group?:{id:string;kind:string;tools:readonly {id:string;tool:string;isRunning:boolean;isError:boolean}[]};
  observe(event:AgentEvent):ToolGroupSite|undefined{
    if(['text','next_steps','team_message','user_message','error','compacting','done'].includes(event.type)){this.group=undefined;return;}
    if(event.type==='tool_call'){
      const call=event.call;
      if(['execute','tool_invoke','run_program','apply_patch'].includes(call.name))return;
      const team=TEAM_ACTIVITY_TOOLS.has(call.name), memory=MEMORY_ACTIVITY_TOOLS.has(call.name), code=CODE_ACTIVITY_TOOLS.has(call.name);
      if((!COMPACT_ACTIVITY_TOOLS.has(call.name)&&!team&&!memory&&!code)||call.input.background===true){this.group=undefined;return;}
      const kind=memory?'memory':code?'code':team?'agents':call.name==='resolve'?'discovery':'operations';
      if(!this.group||this.group.kind!==kind)this.group={id:'tools-'+ ++this.serial,kind,tools:[]};
      this.group={...this.group,tools:[...this.group.tools.slice(-255),{id:call.id,tool:call.name,isRunning:true,isError:false}]};
    }else if(event.type==='tool_result'){
      const group=this.group,tool=group?.tools.find(tool=>tool.id===event.result.callId);
      if(!group||!tool)return;
      if(/^comando in background \[/i.test(event.result.output.trimStart())){this.group=undefined;return;}
      if(event.result.isError&&group.kind!=='memory'&&group.kind!=='code'&&!(tool.tool==='resolve'&&discoveryCorrection(event.result.output))){this.group=undefined;return;}
      this.group={...group,tools:group.tools.map(tool=>tool.id===event.result.callId?{...tool,isRunning:false,isError:!!event.result.isError}:tool)};
    }else return;
    const group=this.group!;
    return {component:'ToolGroup',requestId:group.id,props:{kind:group.kind,
      tools:group.tools.map(tool=>({...tool})),tool_use_ids:group.tools.map(tool=>tool.id),
      isRunning:group.tools.some(tool=>tool.isRunning),isExpanded:false}};
  }
}
