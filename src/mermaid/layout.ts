import type { Direction, GraphDiagram, GraphEdge, GraphNode } from "./model.js";

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface PlacedNode extends Size {
  readonly node: GraphNode;
  readonly x: number;
  readonly y: number;
}

export interface PlacedEdge {
  readonly edge: GraphEdge;
  readonly route: readonly Point[];
  readonly turns: readonly number[];
  readonly self: boolean;
}

export interface GraphLayout extends Size {
  readonly direction: Direction;
  readonly nodes: readonly PlacedNode[];
  readonly edges: readonly PlacedEdge[];
}

export interface LayoutOptions {
  readonly measure: (node: GraphNode) => Size;
  readonly rankGap: number;
  readonly nodeGap: number;
  readonly dummySize: number;
  readonly margin: number;
}

interface Link {
  readonly from: number;
  readonly to: number;
}

function breakCycles(count: number, links: readonly Link[]): Set<number> {
  const outgoing: number[][] = Array.from({ length: count }, () => []);
  links.forEach((link, index) => { if (link.from !== link.to) outgoing[link.from]!.push(index); });
  const state = new Uint8Array(count);
  const reversed = new Set<number>();
  for (let root = 0; root < count; root++) {
    if (state[root]) continue;
    const stack: [number, number][] = [[root, 0]];
    state[root] = 1;
    while (stack.length) {
      const frame = stack[stack.length - 1]!;
      const [vertex, next] = frame;
      const edges = outgoing[vertex]!;
      if (next >= edges.length) { state[vertex] = 2; stack.pop(); continue; }
      frame[1] = next + 1;
      const index = edges[next]!;
      const target = links[index]!.to;
      if (state[target] === 1) reversed.add(index);
      else if (state[target] === 0) { state[target] = 1; stack.push([target, 0]); }
    }
  }
  return reversed;
}

function rankVertices(count: number, links: readonly Link[], reversed: ReadonlySet<number>): Int32Array {
  const outgoing: number[][] = Array.from({ length: count }, () => []);
  const indegree = new Int32Array(count);
  links.forEach((link, index) => {
    if (link.from === link.to) return;
    const [u, v] = reversed.has(index) ? [link.to, link.from] : [link.from, link.to];
    outgoing[u]!.push(v);
    indegree[v]!++;
  });
  const rank = new Int32Array(count);
  const queue: number[] = [];
  for (let vertex = 0; vertex < count; vertex++) if (indegree[vertex] === 0) queue.push(vertex);
  for (let head = 0; head < queue.length; head++) {
    const vertex = queue[head]!;
    for (const target of outgoing[vertex]!) {
      if (rank[target]! < rank[vertex]! + 1) rank[target] = rank[vertex]! + 1;
      if (--indegree[target]! === 0) queue.push(target);
    }
  }
  return rank;
}

function sortLayer(layer: number[], neighbors: readonly number[][], order: Float64Array): void {
  const weight = new Map<number, number>();
  for (const vertex of layer) {
    const around = neighbors[vertex]!;
    let sum = 0;
    for (const other of around) sum += order[other]!;
    weight.set(vertex, around.length ? sum / around.length : order[vertex]!);
  }
  layer.sort((a, b) => weight.get(a)! - weight.get(b)! || order[a]! - order[b]!);
  layer.forEach((vertex, index) => { order[vertex] = index; });
}

function placeLayer(layer: readonly number[], desired: readonly number[], cross: readonly number[], gap: number, x: Float64Array): void {
  const n = layer.length;
  const separation = (i: number): number => (cross[layer[i]!]! + cross[layer[i + 1]!]!) / 2 + gap;
  const forward = [...desired];
  for (let i = 1; i < n; i++) forward[i] = Math.max(forward[i]!, forward[i - 1]! + separation(i - 1));
  const backward = [...desired];
  for (let i = n - 2; i >= 0; i--) backward[i] = Math.min(backward[i]!, backward[i + 1]! - separation(i));
  const merged = forward.map((value, i) => (value + backward[i]!) / 2);
  for (let i = 1; i < n; i++) merged[i] = Math.max(merged[i]!, merged[i - 1]! + separation(i - 1));
  layer.forEach((vertex, i) => { x[vertex] = merged[i]!; });
}

export function layoutGraph(diagram: GraphDiagram, options: LayoutOptions): GraphLayout {
  const horizontal = diagram.direction === "LR" || diagram.direction === "RL";
  const count = diagram.nodes.length;
  const index = new Map(diagram.nodes.map((node, i) => [node.id, i]));
  const sizes = diagram.nodes.map(options.measure);
  const links: Link[] = diagram.edges.map(edge => ({ from: index.get(edge.from) ?? 0, to: index.get(edge.to) ?? 0 }));
  const reversed = breakCycles(count, links);
  const rank = rankVertices(count, links, reversed);
  const vertexRank: number[] = Array.from(rank);
  const main: number[] = sizes.map(size => horizontal ? size.width : size.height);
  const cross: number[] = sizes.map(size => horizontal ? size.height : size.width);
  const chains = links.map((link, i) => {
    if (link.from === link.to) return [];
    const [u, v] = reversed.has(i) ? [link.to, link.from] : [link.from, link.to];
    const chain = [u];
    for (let r = rank[u]! + 1; r < rank[v]!; r++) {
      chain.push(vertexRank.length);
      vertexRank.push(r);
      main.push(0);
      cross.push(options.dummySize);
    }
    chain.push(v);
    return chain;
  });
  const total = vertexRank.length;
  const preds: number[][] = Array.from({ length: total }, () => []);
  const succs: number[][] = Array.from({ length: total }, () => []);
  for (const chain of chains) {
    for (let k = 0; k + 1 < chain.length; k++) {
      succs[chain[k]!]!.push(chain[k + 1]!);
      preds[chain[k + 1]!]!.push(chain[k]!);
    }
  }
  const layerCount = total ? Math.max(...vertexRank) + 1 : 0;
  const layers: number[][] = Array.from({ length: layerCount }, () => []);
  for (let vertex = 0; vertex < total; vertex++) layers[vertexRank[vertex]!]!.push(vertex);
  const order = new Float64Array(total);
  layers.forEach(layer => layer.forEach((vertex, i) => { order[vertex] = i; }));
  const sweeps = total > 400 ? 2 : 4;
  for (let iteration = 0; iteration < sweeps; iteration++) {
    for (let r = 1; r < layerCount; r++) sortLayer(layers[r]!, preds, order);
    for (let r = layerCount - 2; r >= 0; r--) sortLayer(layers[r]!, succs, order);
  }
  const x = new Float64Array(total);
  for (const layer of layers) {
    let cursor = 0;
    for (const vertex of layer) { x[vertex] = cursor + cross[vertex]! / 2; cursor += cross[vertex]! + options.nodeGap; }
  }
  for (let pass = 0; pass < 4; pass++) {
    const down = pass % 2 === 0;
    const sequence = down ? layers.slice(1) : layers.slice(0, -1).reverse();
    for (const layer of sequence) {
      const desired = layer.map(vertex => {
        const around = down ? preds[vertex]! : succs[vertex]!;
        if (!around.length) return x[vertex]!;
        let sum = 0;
        for (const other of around) sum += x[other]!;
        return sum / around.length;
      });
      placeLayer(layer, desired, cross, options.nodeGap, x);
    }
  }
  let minCross = Infinity;
  let maxCross = -Infinity;
  for (let vertex = 0; vertex < total; vertex++) {
    minCross = Math.min(minCross, x[vertex]! - cross[vertex]! / 2);
    maxCross = Math.max(maxCross, x[vertex]! + cross[vertex]! / 2);
  }
  if (!total) { minCross = 0; maxCross = 0; }
  const shift = options.margin - minCross;
  const bandSize = layers.map(layer => layer.reduce((size, vertex) => Math.max(size, main[vertex]!), 0));
  const bandStart: number[] = [];
  let cursor = options.margin;
  for (let r = 0; r < layerCount; r++) { bandStart.push(cursor); cursor += bandSize[r]! + options.rankGap; }
  const mainExtent = (layerCount ? cursor - options.rankGap : cursor) + options.margin;
  const crossExtent = maxCross - minCross + options.margin * 2;
  const point = (vertex: number): Point => {
    const c = x[vertex]! + shift;
    const m = bandStart[vertexRank[vertex]!]! + bandSize[vertexRank[vertex]!]! / 2;
    if (diagram.direction === "TB") return { x: c, y: m };
    if (diagram.direction === "BT") return { x: c, y: mainExtent - m };
    if (diagram.direction === "LR") return { x: m, y: c };
    return { x: mainExtent - m, y: c };
  };
  const turnAt = (a: number, b: number): number => {
    const lower = Math.min(vertexRank[a]!, vertexRank[b]!);
    const m = bandStart[lower]! + bandSize[lower]! + options.rankGap / 2;
    return diagram.direction === "TB" || diagram.direction === "LR" ? m : mainExtent - m;
  };
  const nodes: PlacedNode[] = diagram.nodes.map((node, i) => ({ node, ...point(i), width: sizes[i]!.width, height: sizes[i]!.height }));
  const edges: PlacedEdge[] = diagram.edges.map((edge, i) => {
    const link = links[i]!;
    if (link.from === link.to) {
      const placed = nodes[link.from]!;
      return { edge, route: [{ x: placed.x, y: placed.y }], turns: [], self: true };
    }
    const chain = reversed.has(i) ? [...chains[i]!].reverse() : chains[i]!;
    const turns = chain.slice(1).map((vertex, k) => turnAt(chain[k]!, vertex));
    return { edge, route: chain.map(point), turns, self: false };
  });
  return {
    direction: diagram.direction,
    width: horizontal ? mainExtent : crossExtent,
    height: horizontal ? crossExtent : mainExtent,
    nodes,
    edges,
  };
}
