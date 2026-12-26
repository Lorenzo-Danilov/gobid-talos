import {
  MermaidSyntaxError,
  type Direction,
  type EdgeMarker,
  type EdgeStroke,
  type GraphDiagram,
  type GraphEdge,
  type GraphNode,
  type MermaidDiagram,
  type NodeShape,
  type SequenceArrow,
  type SequenceDiagram,
  type SequenceParticipant,
  type SequenceStep,
} from "./model.js";
import { parsePie } from "./pie.js";

interface Cursor {
  readonly text: string;
  pos: number;
}

interface NodeRef {
  readonly id: string;
  readonly label?: readonly string[];
  readonly shape?: NodeShape;
}

const NODE_SHAPES: readonly (readonly [string, readonly string[], NodeShape])[] = [
  ["(((", [")))"], "double-circle"],
  ["([", ["])"], "stadium"],
  ["((", ["))"], "circle"],
  ["[[", ["]]"], "subroutine"],
  ["[(", [")]"], "cylinder"],
  ["{{", ["}}"], "hexagon"],
  ["[/", ["/]", "\\]"], "parallelogram"],
  ["[\\", ["\\]", "/]"], "parallelogram"],
  ["[", ["]"], "rect"],
  ["(", [")"], "round"],
  ["{", ["}"], "diamond"],
  [">", ["]"], "asymmetric"],
];

const NODE_ID = /[\w\u00C0-\uFFFF]+/y;
const LINK_WITH_TEXT = /\s*(<)?(--|==|-\.)\s+(?![->.=])(.*?)\s+(-{2,}>|-{3,}|={2,}>|={3,}|\.-+>|\.-+|--[xo])(?![\w>])/y;
const LINK = /\s*(<)?(-{2,}|={2,}|-\.+-)(>|[xo](?![\w]))?(?:\s*\|([^|]*)\|)?/y;
const DIRECTIONS: Readonly<Record<string, Direction>> = { TB: "TB", TD: "TB", BT: "BT", LR: "LR", RL: "RL" };

function stripFrontmatter(source: string): string {
  const match = /^\s*---\n[\s\S]*?\n---[ \t]*\n/.exec(source);
  return match ? source.slice(match[0].length) : source;
}

export function cleanLabel(raw: string): readonly string[] {
  let text = raw.trim();
  if (text.length >= 2 && text.startsWith("\"") && text.endsWith("\"")) text = text.slice(1, -1);
  if (text.length >= 2 && text.startsWith("`") && text.endsWith("`")) text = text.slice(1, -1);
  text = text.replace(/#quot;/g, "\"").replace(/#amp;/g, "&").replace(/#lt;/g, "<").replace(/#gt;/g, ">").replace(/#35;/g, "#");
  return text.split(/<br\s*\/?>|\\n/i).map(part => part.replace(/<\/?[a-z][^>]*>/gi, "").trim());
}

function direction(token: string | undefined, fallback: Direction): Direction {
  return (token && DIRECTIONS[token.toUpperCase()]) || fallback;
}

class GraphBuilder {
  private readonly nodes = new Map<string, GraphNode>();
  private readonly edges: GraphEdge[] = [];

  node(ref: NodeRef, fallbackShape: NodeShape = "rect"): string {
    const existing = this.nodes.get(ref.id);
    if (!existing) this.nodes.set(ref.id, { id: ref.id, label: ref.label ?? [ref.id], shape: ref.shape ?? fallbackShape });
    else if (ref.label || ref.shape) this.nodes.set(ref.id, { ...existing, label: ref.label ?? existing.label, shape: ref.shape ?? existing.shape });
    return ref.id;
  }

  has(id: string): boolean {
    return this.nodes.has(id);
  }

  update(id: string, change: (node: GraphNode) => GraphNode): void {
    const current = this.nodes.get(id) ?? { id, label: [id], shape: "rect" as NodeShape };
    this.nodes.set(id, change(current));
  }

  edge(edge: GraphEdge): void {
    this.edges.push(edge);
  }

  build(kind: GraphDiagram["kind"], dir: Direction): GraphDiagram {
    return { kind, direction: dir, nodes: [...this.nodes.values()], edges: [...this.edges] };
  }
}

function readNode(cursor: Cursor): NodeRef | null {
  const { text } = cursor;
  while (text[cursor.pos] === " " || text[cursor.pos] === "\t") cursor.pos++;
  NODE_ID.lastIndex = cursor.pos;
  const match = NODE_ID.exec(text);
  if (!match) return null;
  cursor.pos = NODE_ID.lastIndex;
  let ref: NodeRef = { id: match[0] };
  for (const [opener, closers, shape] of NODE_SHAPES) {
    if (!text.startsWith(opener, cursor.pos)) continue;
    const bodyStart = cursor.pos + opener.length;
    let searchFrom = bodyStart;
    if (text[bodyStart] === "\"") {
      const quote = text.indexOf("\"", bodyStart + 1);
      if (quote >= 0) searchFrom = quote + 1;
    }
    let closeAt = -1;
    let closer = "";
    for (const candidate of closers) {
      const at = text.indexOf(candidate, searchFrom);
      if (at >= 0 && (closeAt < 0 || at < closeAt)) { closeAt = at; closer = candidate; }
    }
    if (closeAt < 0) continue;
    ref = { id: ref.id, label: cleanLabel(text.slice(bodyStart, closeAt)), shape };
    cursor.pos = closeAt + closer.length;
    break;
  }
  const classSuffix = /:::[\w-]+/y;
  classSuffix.lastIndex = cursor.pos;
  if (classSuffix.exec(text)) cursor.pos = classSuffix.lastIndex;
  return ref;
}

function readGroup(cursor: Cursor): NodeRef[] {
  const group: NodeRef[] = [];
  for (;;) {
    const node = readNode(cursor);
    if (!node) return group;
    group.push(node);
    const amp = /\s*&\s*/y;
    amp.lastIndex = cursor.pos;
    if (!amp.exec(cursor.text)) return group;
    cursor.pos = amp.lastIndex;
  }
}

function strokeOf(body: string): EdgeStroke {
  return body.includes("=") ? "thick" : body.includes(".") ? "dotted" : "solid";
}

function endMarker(token: string | undefined): EdgeMarker {
  return token === ">" ? "arrow" : token === "x" ? "cross" : token === "o" ? "circle" : "none";
}

function readLink(cursor: Cursor): Omit<GraphEdge, "from" | "to"> | null {
  LINK_WITH_TEXT.lastIndex = cursor.pos;
  const textual = LINK_WITH_TEXT.exec(cursor.text);
  if (textual) {
    cursor.pos = LINK_WITH_TEXT.lastIndex;
    const closing = textual[4] ?? "";
    const tail = closing.at(-1);
    return { label: cleanLabel(textual[3] ?? "").join(" "), stroke: strokeOf((textual[2] ?? "") + closing),
      start: textual[1] ? "arrow" : "none", end: endMarker(tail === "-" || tail === "=" ? undefined : tail) };
  }
  LINK.lastIndex = cursor.pos;
  const plain = LINK.exec(cursor.text);
  if (!plain) return null;
  cursor.pos = LINK.lastIndex;
  return { label: cleanLabel(plain[4] ?? "").join(" "), stroke: strokeOf(plain[2] ?? ""), start: plain[1] ? "arrow" : "none", end: endMarker(plain[3]) };
}

function parseFlowStatement(statement: string, graph: GraphBuilder): void {
  const cursor: Cursor = { text: statement, pos: 0 };
  let group = readGroup(cursor);
  if (!group.length) return;
  group.forEach(ref => graph.node(ref));
  for (;;) {
    const link = readLink(cursor);
    if (!link) return;
    const next = readGroup(cursor);
    if (!next.length) return;
    for (const target of next) graph.node(target);
    for (const source of group) for (const target of next) graph.edge({ ...link, from: source.id, to: target.id });
    group = next;
  }
}

function parseFlowchart(lines: readonly string[]): GraphDiagram {
  const statements = lines.flatMap(line => line.split(";")).map(line => line.trim()).filter(Boolean);
  const header = /^(?:graph|flowchart)\s*(\w+)?/i.exec(statements[0] ?? "");
  let dir = direction(header?.[1], "TB");
  const graph = new GraphBuilder();
  for (const statement of statements.slice(1)) {
    const dirMatch = /^direction\s+(\w+)/i.exec(statement);
    if (dirMatch) { dir = direction(dirMatch[1], dir); continue; }
    if (/^(subgraph|end|classDef|class|style|linkStyle|click)\b/.test(statement)) continue;
    parseFlowStatement(statement, graph);
  }
  return graph.build("flowchart", dir);
}

function parseState(lines: readonly string[]): GraphDiagram {
  const graph = new GraphBuilder();
  let dir: Direction = "TB";
  let inNote = false;
  const endpoint = (token: string, side: "from" | "to"): string =>
    token === "[*]" ? graph.node({ id: side === "from" ? "__start" : "__end", label: [""], shape: side === "from" ? "start" : "end" })
      : graph.node({ id: token }, "round");
  for (const line of lines.slice(1)) {
    if (inNote) { if (/^end note$/i.test(line)) inNote = false; continue; }
    if (/^note\s+(left|right)\s+of\s+[\w.]+\s*$/i.test(line)) { inNote = true; continue; }
    if (/^(note\b|}|--$|classDef\b|class\b)/i.test(line)) continue;
    const dirMatch = /^direction\s+(\w+)/i.exec(line);
    if (dirMatch) { dir = direction(dirMatch[1], dir); continue; }
    const alias = /^state\s+"([^"]+)"\s+as\s+([\w.]+)/i.exec(line);
    if (alias) { graph.node({ id: alias[2]!, label: cleanLabel(alias[1]!), shape: "round" }); continue; }
    const declared = /^state\s+([\w.]+)\s*(?:<<(\w+)>>)?/i.exec(line);
    if (declared) {
      const special = declared[2]?.toLowerCase();
      graph.node({ id: declared[1]!, ...(special === "choice" ? { shape: "diamond" as NodeShape, label: [""] } : {}),
        ...(special === "fork" || special === "join" ? { shape: "rect" as NodeShape, label: [""] } : {}) }, "round");
      continue;
    }
    const transition = /^(\[\*\]|[\w.]+)\s*-->\s*(\[\*\]|[\w.]+)\s*(?::\s*(.*))?$/.exec(line);
    if (transition) {
      const from = endpoint(transition[1]!, "from");
      const to = endpoint(transition[2]!, "to");
      graph.edge({ from, to, label: (transition[3] ?? "").trim(), stroke: "solid", start: "none", end: "arrow" });
      continue;
    }
    const description = /^([\w.]+)\s*:\s*(.+)$/.exec(line);
    if (description) {
      graph.node({ id: description[1]! }, "round");
      graph.update(description[1]!, node => ({ ...node, label: [...node.label, ...cleanLabel(description[2]!)] }));
    }
  }
  return graph.build("state", dir);
}

const CLASS_NAME = "[\\w.]+(?:~[^~]*~)?";
const CLASS_RELATION = new RegExp(`^(${CLASS_NAME})\\s*(?:"[^"]*"\\s*)?(<\\|--|--\\|>|<\\|\\.\\.|\\.\\.\\|>|\\*--|--\\*|o--|--o|<--|-->|<\\.\\.|\\.\\.>|--|\\.\\.)\\s*(?:"[^"]*"\\s*)?(${CLASS_NAME})\\s*(?::\\s*(.*))?$`);
const RELATION_MARKERS: Readonly<Record<string, readonly [EdgeMarker, EdgeMarker]>> = {
  "<|--": ["triangle", "none"], "--|>": ["none", "triangle"], "<|..": ["triangle", "none"], "..|>": ["none", "triangle"],
  "*--": ["diamond", "none"], "--*": ["none", "diamond"], "o--": ["diamond-open", "none"], "--o": ["none", "diamond-open"],
  "<--": ["arrow", "none"], "-->": ["none", "arrow"], "<..": ["arrow", "none"], "..>": ["none", "arrow"], "--": ["none", "none"], "..": ["none", "none"],
};

function className(raw: string): string {
  return raw.replace(/~([^~]*)~/g, "<$1>");
}

function parseClass(lines: readonly string[]): GraphDiagram {
  const graph = new GraphBuilder();
  let dir: Direction = "TB";
  let openClass: string | null = null;
  const declare = (raw: string): string => {
    const id = raw.replace(/~[^~]*~/g, "");
    if (!graph.has(id)) graph.node({ id, label: [className(raw)], shape: "class" }, "class");
    return id;
  };
  const addMember = (id: string, member: string): void =>
    graph.update(id, node => ({ ...node, label: [...node.label, member.trim()] }));
  for (const line of lines.slice(1)) {
    if (openClass) {
      if (line.startsWith("}")) { openClass = null; continue; }
      addMember(openClass, line);
      continue;
    }
    const dirMatch = /^direction\s+(\w+)/i.exec(line);
    if (dirMatch) { dir = direction(dirMatch[1], dir); continue; }
    const block = new RegExp(`^class\\s+(${CLASS_NAME})\\s*(?:\\["[^"]*"\\])?\\s*\\{\\s*(.*?)\\s*(\\})?$`).exec(line);
    if (block) {
      const id = declare(block[1]!);
      if (block[2]) addMember(id, block[2]);
      if (!block[3]) openClass = id;
      continue;
    }
    const declared = new RegExp(`^class\\s+(${CLASS_NAME})`).exec(line);
    if (declared) { declare(declared[1]!); continue; }
    const relation = CLASS_RELATION.exec(line);
    if (relation) {
      const from = declare(relation[1]!);
      const to = declare(relation[3]!);
      const [start, end] = RELATION_MARKERS[relation[2]!] ?? ["none", "none"];
      graph.edge({ from, to, label: (relation[4] ?? "").trim(), stroke: relation[2]!.includes("..") ? "dotted" : "solid", start, end });
      continue;
    }
    const member = new RegExp(`^(${CLASS_NAME})\\s*:\\s*(.+)$`).exec(line);
    if (member) addMember(declare(member[1]!), member[2]!);
  }
  return graph.build("class", dir);
}

const SEQUENCE_MESSAGE = /^(.+?)\s*(-->>|->>|--x|-x|--\)|-\)|-->|->)\s*([+-]?)\s*(.+?)\s*:\s*(.*)$/;
const SEQUENCE_ARROWS: Readonly<Record<string, readonly [boolean, SequenceArrow]>> = {
  "->>": [false, "filled"], "-->>": [true, "filled"], "->": [false, "open"], "-->": [true, "open"],
  "-x": [false, "cross"], "--x": [true, "cross"], "-)": [false, "async"], "--)": [true, "async"],
};

function parseSequence(lines: readonly string[]): SequenceDiagram {
  const participants = new Map<string, SequenceParticipant>();
  const steps: SequenceStep[] = [];
  const blocks: string[] = [];
  let autonumber = false;
  const participant = (raw: string): string => {
    const id = raw.trim();
    if (!participants.has(id)) participants.set(id, { id, label: id, actor: false });
    return id;
  };
  for (const line of lines.slice(1)) {
    const declared = /^(?:create\s+)?(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/i.exec(line);
    if (declared) {
      const id = declared[2]!.trim();
      participants.set(id, { id, label: (declared[3] ?? id).trim(), actor: declared[1]!.toLowerCase() === "actor" });
      continue;
    }
    if (/^autonumber\b/i.test(line)) { autonumber = true; continue; }
    if (/^(activate|deactivate|title|destroy)\b/i.test(line)) continue;
    const note = /^note\s+(left of|right of|over)\s+([^:]+?)\s*:\s*(.*)$/i.exec(line);
    if (note) {
      const placement = note[1]!.toLowerCase().startsWith("left") ? "left" : note[1]!.toLowerCase().startsWith("right") ? "right" : "over";
      steps.push({ type: "note", placement, over: note[2]!.split(",").map(participant), text: cleanLabel(note[3]!).join(" ") });
      continue;
    }
    const box = /^box\b/i.exec(line);
    if (box) { blocks.push("box"); continue; }
    const block = /^(loop|alt|opt|par|critical|break|rect)\b\s*(.*)$/i.exec(line);
    if (block) { blocks.push(block[1]!.toLowerCase()); steps.push({ type: "block", kind: block[1]!.toLowerCase(), label: block[2]!.trim() }); continue; }
    const branch = /^(else|and|option)\b\s*(.*)$/i.exec(line);
    if (branch) { steps.push({ type: "branch", kind: branch[1]!.toLowerCase(), label: branch[2]!.trim() }); continue; }
    if (/^end$/i.test(line)) { if (blocks.pop() !== "box") steps.push({ type: "end" }); continue; }
    const message = SEQUENCE_MESSAGE.exec(line);
    if (message) {
      const [dashed, arrow] = SEQUENCE_ARROWS[message[2]!] ?? [false, "filled"];
      steps.push({ type: "message", from: participant(message[1]!.replace(/[+-]$/, "")), to: participant(message[4]!),
        label: cleanLabel(message[5]!).join(" "), dashed, arrow });
    }
  }
  return { kind: "sequence", participants: [...participants.values()], steps, autonumber };
}

export function parseMermaid(source: string): MermaidDiagram {
  const text = stripFrontmatter(source.replace(/\r\n?/g, "\n"));
  const lines = text.split("\n").map(line => line.replace(/%%.*$/, "").trim()).filter(Boolean);
  const header = lines[0] ?? "";
  if (/^(graph|flowchart)\b/i.test(header)) return parseFlowchart(lines);
  if (/^sequenceDiagram\b/i.test(header)) return parseSequence(lines);
  if (/^stateDiagram(-v2)?\b/i.test(header)) return parseState(lines);
  if (/^classDiagram(-v2)?\b/i.test(header)) return parseClass(lines);
  if (/^pie\b/i.test(header)) return parsePie(lines);
  throw new MermaidSyntaxError(`unsupported diagram: ${header.split(/\s/)[0] || "empty"}`);
}
