export function liveCommandAllowed(line: string): boolean {
  const [command, ...args] = line.trim().split(/\s+/);
  if (["/voult", "/vault"].includes(command ?? "")) return args.length === 0;
  if (["/collab", "/collaboratori", "/kingdoms", "/warm"].includes(command ?? "")) return args.length === 0;
  if (["/", "/quit", "/exit", "/feedback", "/help", "/commands", "/cmd", "/skills", "/mcp", "/usage", "/tokens", "/active", "/attivi", "/copy", "/editor", "/history", "/cronologia", "/suspend", "/sospendi", "/drafts", "/bozze", "/keys", "/tasti", "/keybindings", "/diff", "/shell", "/bg", "/arch", "/architettura", "/remote", "/remoto", "/split", "/affianca"].includes(command ?? "")) return true;
  return ["/context", "/ctx"].includes(command ?? "")
    && (args.length === 0 || args.length === 1 && ["status", "explain", "details", "settings", "open", "close", "toggle"].includes(args[0]!));
}
