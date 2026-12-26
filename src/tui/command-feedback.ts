import { errorText } from "../core/values.js";
import { plainText } from "./terminal-text.js";

interface FeedbackControl {
  write(text: string): void;
  writeConversation?(text: string): void;
  setStatus(label: string | null): void;
  setRoomStatus?(label: string | null, state?: "running" | "done" | "failed"): void;
  refresh?(): void;
}

export function notifyStatus(ctl: FeedbackControl, text: string, failed = false): void {
  const label = plainText(text).replace(/\s+/g, " ").trim();
  if (!label) return;
  if (ctl.setRoomStatus) ctl.setRoomStatus(label, failed ? "failed" : "done");
  else ctl.setStatus(label);
}

export async function withCommandFeedback<T, C extends FeedbackControl>(
  ctl: C,
  run: (control: C) => Promise<T>,
  show: (lines: readonly string[]) => Promise<void>,
): Promise<T> {
  let output = "";
  let failed = false;
  const commandCtl = new Proxy(ctl, {
    get(target, prop, receiver) {
      if (prop === "write") return (text: string) => { output = (output + text).slice(-256_000); };
      if (prop === "writeConversation") return (target.writeConversation ?? target.write).bind(target);
      if (prop === "chatControl") return Reflect.get(target, prop) ?? target;
      if (prop === "logLength") return () => -1;
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  try { return await run(commandCtl); }
  catch (error) {
    failed = true;
    output += `\n${errorText(error)}`;
    throw error;
  } finally {
    const lines = plainText(output).trim().split("\n").filter(l => l.trim());
    if (lines.length === 1 && lines[0]!.length < 180) notifyStatus(ctl, lines[0]!, failed);
    else if (lines.length > 1 || lines[0]) await show(lines);
    ctl.refresh?.();
  }
}
