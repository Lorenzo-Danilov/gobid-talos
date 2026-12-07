export function sandboxNetworkSeccomp(architecture = process.arch): Buffer {
  const abi = architecture === "x64" ? { audit: 0xc000003e, socket: 41, pair: 53 } : architecture === "arm64" ? { audit: 0xc00000b7, socket: 198, pair: 199 } : undefined;
  if (!abi) throw new Error("Filtro rete sandbox non disponibile per questa architettura");
  const instructions = [
    [0x20, 0, 0, 4],
    [0x15, 1, 0, abi.audit],
    [0x06, 0, 0, 0x80000000],
    [0x20, 0, 0, 0],
    [0x35, 0, 1, 0x40000000],
    [0x06, 0, 0, 0x80000000],
    [0x15, 6, 0, 425],
    [0x15, 2, 0, abi.socket],
    [0x15, 1, 0, abi.pair],
    [0x06, 0, 0, 0x7fff0000],
    [0x20, 0, 0, 16],
    [0x15, 2, 0, 2],
    [0x15, 1, 0, 10],
    [0x06, 0, 0, 0x00050001],
    [0x06, 0, 0, 0x7fff0000],
  ];
  const bytes = Buffer.alloc(instructions.length * 8);
  instructions.forEach(([code, yes, no, operand], index) => { bytes.writeUInt16LE(code!, index * 8); bytes.writeUInt8(yes!, index * 8 + 2); bytes.writeUInt8(no!, index * 8 + 3); bytes.writeUInt32LE(operand! >>> 0, index * 8 + 4); });
  return bytes;
}
