import type {HookPermissionPrompt,HookPermissionSource,ToolCallPart} from './types.js';
import {redactSecrets} from './secrets.js';
export function hookPermissionPrompt(call:ToolCallPart,hooks:readonly HookPermissionSource[]):HookPermissionPrompt {
  const input=call.input;
  const command=typeof input.command==='string'?input.command:Array.isArray(input.argv)?input.argv.map(arg=>JSON.stringify(arg)).join(' ')
    :typeof input.path==='string'?call.name+' '+input.path:call.name+'\n'+JSON.stringify(input,null,2);
  return {tool:call.name,command:redactSecrets(command),...(typeof input.description==='string'?{description:redactSecrets(input.description)}:{}),
    hooks:hooks.map(hook=>({...hook,reason:redactSecrets(hook.reason)}))};
}
export function hookPermissionText(prompt:HookPermissionPrompt):string {
  return [prompt.description,prompt.command,...prompt.hooks.map(hook=>`Hook ${hook.event}: ${hook.reason}${hook.source?'\n['+hook.source+']':''}`)].filter(Boolean).join('\n\n');
}
