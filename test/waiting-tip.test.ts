import test from "node:test";
import assert from "node:assert/strict";
import { waitingTip, renderWaitingTip } from "../src/tui/waiting-tip.js";
import { renderLinkButtons, linkOpenCommand } from "../src/tui/link-button.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";

test("branded waiting tips retain the correct clickable destinations through compact wrapping and styling",()=>{
 const original=getLanguage();
 try {
  for(const language of ["it","en"] as const){
   setLanguage(language);
   const cases=[{slot:0,url:"https://gobidgroup.com",label:"GobidGroup"}];
   for(const item of cases)for(const width of [20,30,48,80,120]){
    const tip=waitingTip(12000+item.slot*30000)!;
    const rows=renderWaitingTip(tip,width,text=>"\x1b[90m"+text+"\x1b[0m");
    const rendered=renderLinkButtons(rows),links=rendered.links;
    assert.ok(links.length>0);assert.ok(links.every(link=>link.href===item.url));
    assert.ok(!plainText(rows.join("\n")).includes(item.url));
    for(const row of rendered.rows)assert.ok(terminalWidth(row)<width);
    const clickable=links.map(link=>plainText(rendered.rows[link.row-1]!).slice(link.start-1,link.end)).join("");
    assert.equal(clickable,item.label);
    for(const link of links){
     const hover=renderLinkButtons(rows,{x:link.start,y:link.row});
     assert.deepEqual(hover.links,links);
     assert.equal(linkOpenCommand(link.href,"linux",{})?.args[0],item.url);
    }
   }
  }
 } finally {setLanguage(original);}
});

test("tip timing stays quiet between slots and command suggestions are not external links",()=>{
 for(const elapsed of [-1,0,11999,24000,41999,NaN,Infinity])assert.equal(waitingTip(elapsed),null);
 const tip=waitingTip(12000+4*30000)!;
 const rows=renderWaitingTip(tip,80);
 assert.match(plainText(rows.join("\n")),/\/model/);
 assert.deepEqual(renderLinkButtons(rows).links,[]);
});
