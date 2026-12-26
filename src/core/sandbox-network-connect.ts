import { connect, type Socket } from "node:net";

const NEXT_ADDRESS_AFTER_MS = 2000;

interface ConnectionOwner { readonly track: (socket: Socket) => Socket; readonly stopped: () => boolean }

function openConnection(host: string, port: number, track: ConnectionOwner["track"], waitMs?: number): Promise<Socket> {
  return new Promise((done, fail) => {
    const socket = track(connect({ host, port }));
    const timer = waitMs === undefined ? undefined : setTimeout(() => socket.destroy(), waitMs);
    const failed = (): void => { clearTimeout(timer); fail(new Error("Destinazione sandbox non raggiungibile")); };
    socket.once("error", failed); socket.once("close", failed);
    socket.once("connect", () => { clearTimeout(timer); socket.removeListener("error", failed); socket.removeListener("close", failed); done(socket); });
  });
}

export async function firstConnection(addresses: readonly string[], port: number, owner: ConnectionOwner): Promise<{ readonly address: string; readonly socket: Socket }> {
  for (const [index, address] of addresses.entries()) {
    if (owner.stopped()) break;
    const last = index === addresses.length - 1;
    const socket = await openConnection(address, port, owner.track, last ? undefined : NEXT_ADDRESS_AFTER_MS).catch(() => undefined);
    if (socket) return { address, socket };
  }
  throw new Error("Destinazione sandbox non raggiungibile");
}

export async function reachableAddress(addresses: readonly string[], port: number, owner: ConnectionOwner): Promise<string> {
  if (addresses.length === 1) return addresses[0]!;
  const { address, socket } = await firstConnection(addresses, port, owner);
  socket.on("error", () => {}); socket.destroy();
  return address;
}
