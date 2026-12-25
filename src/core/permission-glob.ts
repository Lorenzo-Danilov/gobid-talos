export function permissionGlob(pattern: string, text: string, path = false): boolean {
  let previous = new Uint8Array(text.length + 1); previous[0] = 1;
  for (let index = 0; index < pattern.length; index++) {
    const token = pattern[index]!, next = new Uint8Array(text.length + 1);
    if (token === "*") {
      const double = pattern[index + 1] === "*"; if (double) index++;
      if (double && path && pattern[index + 1] === "/") {
        index++; let seen = false;
        for (let offset = 0; offset <= text.length; offset++) { next[offset] = previous[offset]! || seen && text[offset - 1] === "/" ? 1 : 0; seen ||= previous[offset] === 1; }
      } else {
        next[0] = previous[0]!;
        for (let offset = 1; offset <= text.length; offset++) next[offset] = previous[offset]! || next[offset - 1] && (!path || double || text[offset - 1] !== "/") ? 1 : 0;
      }
    } else for (let offset = 1; offset <= text.length; offset++) next[offset] = previous[offset - 1] && (token === "?" && (!path || text[offset - 1] !== "/") || token === text[offset - 1]) ? 1 : 0;
    previous = next;
  }
  return previous[text.length] === 1;
}
