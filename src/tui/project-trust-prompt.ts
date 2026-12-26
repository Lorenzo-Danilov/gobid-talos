import {stdin,stdout} from "node:process";
import {DEFAULT_UI} from "../core/config.js";
import {CliCancelled} from "../core/cli-cancelled.js";
import {makeTheme} from "./branding.js";
import {startupThemeSpec} from "./startup-theme.js";
import {initializeLanguage} from "./language-preference.js";
import {tr} from "./i18n.js";
import {selectOption} from "./selector.js";
import {startupLinear} from "./screen-reader.js";
import {onlyInherited} from "./project-trust-panel.js";

export async function promptProjectTrust(input:{cwd:string;resources:readonly string[];env:NodeJS.ProcessEnv},
  select:typeof selectOption=selectOption, interactive=Boolean(stdin.isTTY&&stdout.isTTY)):Promise<boolean>{
  if(!interactive)return false;
  initializeLanguage(input.env);
  const theme=makeTheme(DEFAULT_UI,startupThemeSpec(input.env,input.cwd));
  let rows=0;
  const inherited=onlyInherited(input.resources);
  const selected=await select<boolean>({title:inherited?tr("Skill delle cartelle superiori","Skills from the folders above"):tr("Fiducia nel progetto","Project trust"),
    projectTrust:{cwd:input.cwd,resources:input.resources},theme,current:false,mouse:false,filterable:false,
    options:[
      {value:false,label:inherited?tr("Continua senza queste skill","Continue without these skills"):tr("Continua senza risorse locali","Continue without local resources"),detail:tr("Le risorse elencate non vengono caricate.","The listed resources will not be loaded.")},
      {value:true,label:inherited?tr("Usa queste skill","Use these skills"):tr("Mi fido di questo progetto","I trust this project"),
        detail:inherited?tr("Talos le carica quando lavori in questa cartella.","Talos loads them when you work in this folder."):tr("Carica le risorse locali in Talos.","Load the local resources into Talos.")},
    ],terminalColumns:()=>stdout.columns||80,
    ctl:{linear:startupLinear(input.env),pause(){},resume(){},write:text=>{stdout.write(text);},setOverlay(lines){
      if(rows)stdout.write(`\x1b[${rows}A\r\x1b[J`);
      rows=lines?.length??0;
      if(lines)stdout.write(lines.join("\n")+"\n");
    }},
  });
  if(!selected)throw new CliCancelled(tr("Avvio annullato.","Startup cancelled."));
  return selected.value;
}
