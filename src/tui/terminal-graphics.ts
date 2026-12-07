import {randomInt} from "node:crypto";
import { deflateSync } from "node:zlib";
import { decodeModPng } from "./mod-png.js";

export interface TerminalImage {
  readonly x: number; readonly y: number; readonly columns: number; readonly rows: number;
  readonly imageColumns: number; readonly imageRows: number;
  readonly background?:readonly [number,number,number];
  readonly clipTop?:number;readonly clipBottom?:number;
  readonly source: Readonly<Record<string, unknown>>;
}
export type ImageProtocol = "kitty" | "iterm2" | "cells";
export function imageProtocol(env: NodeJS.ProcessEnv, tty: boolean): ImageProtocol {
  if (!tty || env.TERM === "dumb" || env.TMUX || env.STY) return "cells";
  const explicit = env.TALOS_IMAGE_PROTOCOL;
  if (explicit === "cells" || explicit === "kitty" || explicit === "iterm2") return explicit;
  if (env.KITTY_WINDOW_ID || env.TERM === "xterm-kitty" || env.TERM_PROGRAM === "ghostty") return "kitty";
  if (env.TERM_PROGRAM === "iTerm.app") return "iterm2";
  return "cells";
}
function bytes(value: unknown): Buffer {
  if (typeof value !== "string" || value.length > 2796204) throw new Error("Frame grafico troppo grande");
  const result = Buffer.from(value, "base64");
  if (result.length > 2 * 1024 * 1024 || result.toString("base64") !== value) throw new Error("Frame grafico base64 non valido");
  return result;
}
function pixels(source: TerminalImage["source"]) {
  if (typeof source.png === "string") return { ...decodeModPng(bytes(source.png)), png: bytes(source.png) };
  if (typeof source.rgba !== "string" || !Number.isInteger(source.width) || !Number.isInteger(source.height)
    || Number(source.width) < 1 || Number(source.width) > 2048 || Number(source.height) < 1 || Number(source.height) > 2048) throw new Error("Sorgente pixel non supportata");
  const rgba = bytes(source.rgba), width = Number(source.width), height = Number(source.height);
  if (rgba.length !== width * height * 4) throw new Error("Dimensione pixel non valida");
  return { width, height, rgba, png: undefined };
}
function chunk(name: string, body: Buffer): Buffer {
  const value = Buffer.concat([Buffer.from(name), body]); let crc = 0xffffffff;
  for (const byte of value) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1; }
  const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
  length.writeUInt32BE(body.length); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, value, checksum]);
}
function png(width: number, height: number, rgba: Buffer): Buffer {
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
let sequence = randomInt(0x40000000,0x70000000);
export class TerminalGraphics {
  private ids: number[] = [];
  private occupied: number[] = [];
  constructor(readonly protocol: ImageProtocol) {}
  clear(): { commands: string; repaint: boolean } {
    let commands = "";
    if (this.protocol === "kitty") commands = this.ids.map(id => `\x1b_Ga=d,d=I,i=${id},q=2\x1b\\`).join("");
    else if (this.occupied.length) commands = "\x1b7" + [...new Set(this.occupied)].map(row => `\x1b[${row + 1};1H\x1b[2K`).join("") + "\x1b8";
    const repaint = this.ids.length > 0 || this.occupied.length > 0;
    this.ids = []; this.occupied = []; return { commands, repaint };
  }
  draw(images: readonly TerminalImage[], columns: number, rows: number): string {
    if (this.protocol === "cells") return "";
    let commands = "", budget = 0,pixelBudget=0;
    for (const image of images.slice(0, 32)) {
      const dimensions = [image.x, image.y, image.columns, image.rows, image.imageColumns, image.imageRows, columns, rows,...(image.clipTop===undefined?[]:[image.clipTop]),...(image.clipBottom===undefined?[]:[image.clipBottom])];
      if (dimensions.some(value => !Number.isSafeInteger(value) || Math.abs(value) > 10000) || image.imageColumns < 1 || image.imageRows < 1) continue;
      const x = Math.max(0, image.x), y = Math.max(0, image.y,image.clipTop??0), right = Math.min(columns, image.x + image.columns);
      const bottom = Math.min(image.clipBottom??rows,rows - (this.protocol === "iterm2" ? 1 : 0), image.y + image.rows);
      if (right <= x || bottom <= y) continue;
      try {
        const decoded = pixels(image.source);pixelBudget+=decoded.rgba.length;if(pixelBudget>32*1024*1024)break;
        const left = Math.floor((x - image.x) * decoded.width / image.imageColumns), top = Math.floor((y - image.y) * decoded.height / image.imageRows);
        const width = Math.min(decoded.width - left, Math.max(1, Math.ceil((right - x) * decoded.width / image.imageColumns)));
        const height = Math.min(decoded.height - top, Math.max(1, Math.ceil((bottom - y) * decoded.height / image.imageRows)));
        if (width < 1 || height < 1) continue;
        let payload: Buffer, format: number;
        if (this.protocol === "kitty") { payload = decoded.png ?? deflateSync(decoded.rgba); format = decoded.png ? 100 : 32; }
        else if(decoded.png&&left===0&&top===0&&width===decoded.width&&height===decoded.height){payload=decoded.png;format=100;}
        else {
          const cropped = Buffer.alloc(width * height * 4);
          for (let row = 0; row < height; row++) decoded.rgba.copy(cropped, row * width * 4, ((top + row) * decoded.width + left) * 4, ((top + row) * decoded.width + left + width) * 4);
          payload = png(width, height, cropped); format = 100;
        }
        budget += payload.length;
        if (budget > 8 * 1024 * 1024) break;
        const encoded = payload.toString("base64");
        commands += '\x1b7';
        const color=image.background,bg=color?.length===3&&color.every(value=>Number.isInteger(value)&&value>=0&&value<=255)?`\x1b[48;2;${color.join(';')}m`:'\x1b[49m';
        for(let row=y;row<bottom;row++)commands+=`\x1b[${row+1};${x+1}H`+bg+' '.repeat(right-x);
        commands += `\x1b[${y + 1};${x + 1}H`;
        if (this.protocol === "kitty") {
          const id = sequence++; this.ids.push(id);
          const header = `a=T,t=d,f=${format},i=${id},q=2,C=1,c=${right - x},r=${bottom - y},x=${left},y=${top},w=${width},h=${height}` + (format === 32 ? `,s=${decoded.width},v=${decoded.height},o=z` : "");
          for (let at = 0; at < encoded.length; at += 4096) commands += `\x1b_G${at ? "" : header + ","}m=${at + 4096 < encoded.length ? 1 : 0};${encoded.slice(at, at + 4096)}\x1b\\`;
        } else {
          commands += `\x1b]1337;MultipartFile=inline=1;size=${payload.length};width=${right - x};height=${bottom - y};preserveAspectRatio=0\x07`;
          for (let at = 0; at < encoded.length; at += 32768) commands += `\x1b]1337;FilePart=${encoded.slice(at, at + 32768)}\x07`;
          commands += "\x1b]1337;FileEnd\x07";
          for (let row = y; row < bottom; row++) this.occupied.push(row);
        }
        commands += "\x1b8";
      } catch { }
    }
    return commands;
  }
}
