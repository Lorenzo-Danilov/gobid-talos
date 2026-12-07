import { describe, expect, it } from "bun:test";
import { readClipboardImage } from "../src/tui/clipboard-image.js";

describe("readClipboardImage", () => {
  it("ritorna sempre un esito strutturato, senza lanciare", async () => {
    const res = await readClipboardImage();
    expect(typeof res.ok).toBe("boolean");
    if (res.ok) {
      expect(res.bytes.length).toBeGreaterThan(0);
      expect(res.mime.startsWith("image/")).toBe(true);
    } else {
      expect(["empty", "unsupported", "busy", "timeout"]).toContain(res.reason);
      expect(typeof res.detail).toBe("string");
    }
  }, 10_000);
});

it('WSL reads images through Windows PowerShell without wl-paste', async()=>{
 const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 if(process.platform!=='linux')return;
 const root=mkdtempSync(join(tmpdir(),'talos-wsl-clipboard-'));
 const previous={PATH:process.env.PATH,WSL_DISTRO_NAME:process.env.WSL_DISTRO_NAME};
 try{
  writeFileSync(join(root,'powershell.exe'),"#!/bin/sh\nprintf '\\211PNG\\015\\012\\032\\012'\n",{mode:0o700});
  process.env.PATH=root;process.env.WSL_DISTRO_NAME='Ubuntu';
  const result=await readClipboardImage();expect(result.ok).toBe(true);
  if(result.ok)expect(result.mime).toBe('image/png');
 }finally{
  for(const [key,value]of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  rmSync(root,{recursive:true,force:true});
 }
});
