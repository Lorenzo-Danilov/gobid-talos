import {stdin,stdout} from "node:process";
import {DEFAULT_UI} from "../core/config.js";
import {CliCancelled} from "../core/cli-cancelled.js";
import {globalSettingsPath} from "../core/settings.js";
import {readConfigObject} from "../core/config-storage.js";
import {makeTheme} from "./branding.js";
import {BUILTIN_THEMES,defaultThemeName,findTheme,loadThemes} from "./theme.js";
import {initializeLanguage} from "./language-preference.js";
import {tr} from "./i18n.js";
import {selectOption} from "./selector.js";

export async function promptProjectTrust(input:{cwd:string;resources:readonly string[];env:NodeJS.ProcessEnv},
  select:typeof selectOption=selectOption, interactive=Boolean(stdin.isTTY&&stdout.isTTY)):Promise<boolean>{
  if(!interactive)return false;
  initializeLanguage(input.env);
  const path=globalSettingsPath(input.env), config=path?readConfigObject(path):{};
  const ui=config["ui"] as {theme?:unknown}|undefined;
  const name=typeof ui?.theme==="string"?ui.theme:defaultThemeName(input.env);
  const themes=input.env["TALOS_NO_GLOBAL_CONFIG"]==="1"?BUILTIN_THEMES:loadThemes(input.cwd,input.env,false).themes;
  const theme=makeTheme(DEFAULT_UI,findTheme(themes,name)??findTheme(BUILTIN_THEMES,defaultThemeName(input.env)));
  let rows=0;
  const selected=await select<boolean>({title:tr("Fiducia nel progetto","Project trust"),
    projectTrust:{cwd:input.cwd,resources:input.resources},theme,current:false,mouse:false,filterable:false,
    options:[
      {value:false,label:tr("Continua senza risorse locali","Continue without local resources"),detail:tr("Le risorse elencate non vengono caricate.","The listed resources will not be loaded.")},
      {value:true,label:tr("Mi fido di questo progetto","I trust this project"),detail:tr("Carica le risorse locali in Talos.","Load the local resources into Talos.")},
    ],terminalColumns:()=>stdout.columns||80,
    ctl:{pause(){},resume(){},write:text=>{stdout.write(text);},setOverlay(lines){
      if(rows)stdout.write(`\x1b[${rows}A\r\x1b[J`);
      rows=lines?.length??0;
      if(lines)stdout.write(lines.join("\n")+"\n");
    }},
  });
  if(!selected)throw new CliCancelled(tr("Avvio annullato.","Startup cancelled."));
  return selected.value;
}
