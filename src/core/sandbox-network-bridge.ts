import * as fs from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import { createSandboxFifoChannel } from "./sandbox-network-fifo.js";
import { createSandboxSocketRelay } from "./sandbox-network-relay.js";

export function startSandboxNetworkBridge(proxySocket: string, directory: string, signal?: AbortSignal) {
  const toHost = join(directory, "to-host.fifo"), fromHost = join(directory, "from-host.fifo"), script = join(directory, "bridge.cjs");
  execFileSync("/usr/bin/mkfifo", ["-m", "600", "--", toHost, fromHost], { timeout: 5000 });
  let closed = false, relay: ReturnType<typeof createSandboxSocketRelay>;
  const channel = createSandboxFifoChannel(fs, toHost, fromHost, message => relay.receive(message), () => close());
  relay = createSandboxSocketRelay(message => channel.send(message), () => connect(proxySocket));
  const close = () => { if (closed) return; closed = true; signal?.removeEventListener("abort", close); relay.close(); channel.close(); };
  const program = `const fs=require('node:fs'),net=require('node:net'),{spawn}=require('node:child_process');
const createChannel=${createSandboxFifoChannel.toString()};
const createRelay=${createSandboxSocketRelay.toString()};
let child,relay,closing=false;
const stop=(code=1)=>{if(closing)return;closing=true;server.close();relay?.close();channel.close();if(child&&!child.killed)child.kill('SIGTERM');setTimeout(()=>process.exit(code),30);};
const channel=createChannel(fs,${JSON.stringify(fromHost)},${JSON.stringify(toHost)},message=>relay.receive(message),()=>stop());
relay=createRelay(message=>channel.send(message));
const server=net.createServer(socket=>{try{relay.accept(socket);}catch{socket.destroy();}});server.maxConnections=64;
server.on('error',()=>stop());
server.listen(0,'127.0.0.1',()=>{
 const endpoint='http://127.0.0.1:'+server.address().port;
 const env={...process.env,HTTP_PROXY:endpoint,HTTPS_PROXY:endpoint,ALL_PROXY:endpoint,http_proxy:endpoint,https_proxy:endpoint,all_proxy:endpoint,NO_PROXY:'',no_proxy:''};
 const [command,...args]=process.argv.slice(2);if(!command){stop();return;}
 child=spawn(command,args,{stdio:'inherit',env});child.on('error',()=>stop());child.on('exit',(code,signal)=>stop(code??(signal==='SIGINT'?130:143)));
});
process.on('SIGTERM',()=>stop(143));process.on('SIGINT',()=>stop(130));
`;
  try { fs.writeFileSync(script, program, { flag: "wx", mode: 0o600 }); }
  catch (error) { close(); throw error; }
  signal?.addEventListener("abort", close, { once: true }); if (signal?.aborted) close();
  return { script, paths: [script, toHost, fromHost], close };
}
