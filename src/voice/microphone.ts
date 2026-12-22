import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { isWsl, wslPowerShellPath } from "../tools/computer-wsl.js";

export interface MicrophoneSpec {
  readonly label: string;
  readonly command: string;
  readonly args: readonly string[];
}

export interface Microphone {
  readonly label: string;
  stop(): void;
}

export interface MicrophoneHandlers {
  readonly audio: (chunk: Buffer) => void;
  readonly end: (error?: string) => void;
}

export type SpawnLike = (command: string, args: readonly string[], options: { readonly stdio: ["ignore", "pipe", "pipe"]; readonly windowsHide: true; readonly env: NodeJS.ProcessEnv }) => ChildProcess;

export const WINDOWS_MICROPHONE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
public static class TalosMicrophone {
  [StructLayout(LayoutKind.Sequential)] public struct WaveFormat { public short Tag; public short Channels; public int Rate; public int BytesPerSecond; public short BlockAlign; public short Bits; public short Extra; }
  [StructLayout(LayoutKind.Sequential)] public struct WaveHeader { public IntPtr Data; public int Length; public int Recorded; public IntPtr User; public int Flags; public int Loops; public IntPtr Next; public IntPtr Reserved; }
  [DllImport("winmm.dll")] static extern int waveInOpen(out IntPtr handle, int device, ref WaveFormat format, IntPtr callback, IntPtr instance, int flags);
  [DllImport("winmm.dll")] static extern int waveInPrepareHeader(IntPtr handle, IntPtr header, int size);
  [DllImport("winmm.dll")] static extern int waveInUnprepareHeader(IntPtr handle, IntPtr header, int size);
  [DllImport("winmm.dll")] static extern int waveInAddBuffer(IntPtr handle, IntPtr header, int size);
  [DllImport("winmm.dll")] static extern int waveInStart(IntPtr handle);
  [DllImport("winmm.dll")] static extern int waveInReset(IntPtr handle);
  [DllImport("winmm.dll")] static extern int waveInClose(IntPtr handle);
  public static int Run(int rate) {
    WaveFormat format = new WaveFormat { Tag = 1, Channels = 1, Rate = rate, Bits = 16, BlockAlign = 2, BytesPerSecond = rate * 2, Extra = 0 };
    IntPtr handle;
    int opened = waveInOpen(out handle, -1, ref format, IntPtr.Zero, IntPtr.Zero, 0);
    if (opened != 0) { Console.Error.WriteLine("microphone unavailable: waveInOpen " + opened); return 2; }
    int count = 6, size = rate / 10 * 2, headerSize = Marshal.SizeOf(typeof(WaveHeader));
    IntPtr[] headers = new IntPtr[count];
    for (int i = 0; i < count; i++) {
      WaveHeader header = new WaveHeader { Data = Marshal.AllocHGlobal(size), Length = size };
      headers[i] = Marshal.AllocHGlobal(headerSize);
      Marshal.StructureToPtr(header, headers[i], false);
      waveInPrepareHeader(handle, headers[i], headerSize);
      waveInAddBuffer(handle, headers[i], headerSize);
    }
    Stream output = Console.OpenStandardOutput();
    byte[] buffer = new byte[size];
    waveInStart(handle);
    try {
      while (true) {
        bool ready = false;
        for (int i = 0; i < count; i++) {
          WaveHeader header = (WaveHeader)Marshal.PtrToStructure(headers[i], typeof(WaveHeader));
          if ((header.Flags & 1) == 0) continue;
          ready = true;
          Marshal.Copy(header.Data, buffer, 0, header.Recorded);
          output.Write(buffer, 0, header.Recorded);
          output.Flush();
          waveInUnprepareHeader(handle, headers[i], headerSize);
          header.Flags = 0; header.Recorded = 0;
          Marshal.StructureToPtr(header, headers[i], false);
          waveInPrepareHeader(handle, headers[i], headerSize);
          waveInAddBuffer(handle, headers[i], headerSize);
        }
        if (!ready) Thread.Sleep(15);
      }
    } catch (IOException) {
    } finally { waveInReset(handle); waveInClose(handle); }
    return 0;
  }
}
'@
exit [TalosMicrophone]::Run(__RATE__)
`;

function onPath(name: string, env: NodeJS.ProcessEnv): string | undefined {
  for (const dir of (env["PATH"] ?? "").split(delimiter).filter(Boolean)) {
    const path = join(dir, name);
    if (existsSync(path)) return path;
  }
  return undefined;
}

function powershellSpec(executable: string, rate: number, label: string): MicrophoneSpec {
  const script = WINDOWS_MICROPHONE_SCRIPT.replace("__RATE__", String(rate));
  return { label, command: executable, args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")] };
}

export function microphoneSpec(options: { readonly rate: number; readonly env: NodeJS.ProcessEnv; readonly platform?: string;
  readonly custom?: string; readonly find?: (name: string) => string | undefined }): MicrophoneSpec | { readonly error: string } {
  const { rate, env } = options;
  const platform = options.platform ?? process.platform;
  const find = options.find ?? ((name: string) => onPath(name, env));
  if (options.custom?.trim()) {
    const command = options.custom.replaceAll("{rate}", String(rate));
    return platform === "win32" ? { label: command, command: "cmd.exe", args: ["/d", "/s", "/c", command] } : { label: command, command: "/bin/sh", args: ["-c", command] };
  }
  if (platform === "win32") {
    const executable = find("powershell.exe");
    return executable ? powershellSpec(executable, rate, "Windows waveIn") : { error: "PowerShell non trovato" };
  }
  if (isWsl(env, platform) && env["TALOS_COMPUTER_BACKEND"] !== "linux") {
    const executable = wslPowerShellPath(env);
    return executable ? powershellSpec(executable, rate, "Windows waveIn via WSL")
      : { error: "WSL: PowerShell Windows non trovato. Abilita interop o imposta un comando microfono." };
  }
  const pcm = ["-t", "raw", "-r", String(rate), "-e", "signed", "-b", "16", "-c", "1", "-"];
  if (platform === "linux") {
    const parecord = find("parecord");
    if (parecord) return { label: "PulseAudio parecord", command: parecord, args: ["--raw", "--format=s16le", `--rate=${rate}`, "--channels=1"] };
    const arecord = find("arecord");
    if (arecord) return { label: "ALSA arecord", command: arecord, args: ["-q", "-t", "raw", "-f", "S16_LE", "-r", String(rate), "-c", "1"] };
  }
  if (platform === "darwin") {
    const sox = find("sox");
    if (sox) return { label: "SoX", command: sox, args: ["-q", "-d", ...pcm] };
  }
  const ffmpeg = find("ffmpeg");
  if (ffmpeg) {
    const input = platform === "darwin" ? ["-f", "avfoundation", "-i", ":0"] : ["-f", "pulse", "-i", "default"];
    return { label: "ffmpeg", command: ffmpeg, args: ["-hide_banner", "-loglevel", "error", ...input, "-ac", "1", "-ar", String(rate), "-f", "s16le", "-"] };
  }
  return { error: platform === "darwin" ? "Nessun registratore trovato: installa sox o ffmpeg." : "Nessun registratore trovato: installa pulseaudio-utils (parecord), alsa-utils o ffmpeg." };
}

export function openMicrophone(spec: MicrophoneSpec, handlers: MicrophoneHandlers, env: NodeJS.ProcessEnv,
  spawn: SpawnLike = nodeSpawn as unknown as SpawnLike): Microphone {
  const child = spawn(spec.command, spec.args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env });
  let stopped = false, ended = false, stderr = "";
  const end = (error?: string): void => { if (ended) return; ended = true; handlers.end(error); };
  child.stdout?.on("data", (chunk: Buffer) => { if (!stopped) handlers.audio(chunk); });
  child.stderr?.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-1000); });
  child.on("error", error => end(`${spec.label}: ${error.message}`));
  child.on("close", code => end(stopped || code === 0 ? undefined : stderr.trim() || `${spec.label} terminato con codice ${code}`));
  return {
    label: spec.label,
    stop: () => { if (stopped) return; stopped = true; child.kill(); },
  };
}
