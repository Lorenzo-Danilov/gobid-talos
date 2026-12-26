export type Direction = "TB" | "BT" | "LR" | "RL";

export type NodeShape =
  | "rect" | "round" | "stadium" | "circle" | "double-circle" | "diamond" | "hexagon" | "cylinder"
  | "subroutine" | "parallelogram" | "asymmetric" | "start" | "end" | "class";

export type EdgeStroke = "solid" | "dotted" | "thick";

export type EdgeMarker = "none" | "arrow" | "cross" | "circle" | "triangle" | "diamond" | "diamond-open";

export interface GraphNode {
  readonly id: string;
  readonly label: readonly string[];
  readonly shape: NodeShape;
}

export interface GraphEdge {
  readonly from: string;
  readonly to: string;
  readonly label: string;
  readonly stroke: EdgeStroke;
  readonly start: EdgeMarker;
  readonly end: EdgeMarker;
}

export interface GraphDiagram {
  readonly kind: "flowchart" | "state" | "class";
  readonly direction: Direction;
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
}

export interface SequenceParticipant {
  readonly id: string;
  readonly label: string;
  readonly actor: boolean;
}

export type SequenceArrow = "filled" | "open" | "cross" | "async";

export type SequenceStep =
  | { readonly type: "message"; readonly from: string; readonly to: string; readonly label: string; readonly dashed: boolean; readonly arrow: SequenceArrow }
  | { readonly type: "note"; readonly placement: "left" | "right" | "over"; readonly over: readonly string[]; readonly text: string }
  | { readonly type: "block"; readonly kind: string; readonly label: string }
  | { readonly type: "branch"; readonly kind: string; readonly label: string }
  | { readonly type: "end" };

export interface SequenceDiagram {
  readonly kind: "sequence";
  readonly participants: readonly SequenceParticipant[];
  readonly steps: readonly SequenceStep[];
  readonly autonumber: boolean;
}

export interface PieDiagram {
  readonly kind: "pie";
  readonly title: string;
  readonly showData: boolean;
  readonly slices: readonly { readonly label: string; readonly value: number }[];
}

export type MermaidDiagram = GraphDiagram | SequenceDiagram | PieDiagram;

export class MermaidSyntaxError extends Error {
  override readonly name = "MermaidSyntaxError";
}
