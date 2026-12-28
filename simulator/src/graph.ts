import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type GraphNode = [number, number];

export type GraphEdge = {
  a: number;
  b: number;
  meters: number;
  name: string;
  highway: string;
};

export type RoadGraph = {
  source: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  neighbors: number[][];
};

export async function loadGraph(): Promise<RoadGraph> {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "pune-graph.json");
  const raw = JSON.parse(await readFile(file, "utf8")) as Omit<RoadGraph, "neighbors">;
  const neighbors = raw.nodes.map(() => [] as number[]);
  raw.edges.forEach((edge, index) => {
    neighbors[edge.a].push(index);
    neighbors[edge.b].push(index);
  });
  return { ...raw, neighbors };
}

export function otherNode(edge: GraphEdge, node: number): number {
  return edge.a === node ? edge.b : edge.a;
}

export function interpolate(graph: RoadGraph, edge: GraphEdge, from: number, meters: number): GraphNode {
  const start = graph.nodes[from];
  const end = graph.nodes[otherNode(edge, from)];
  const t = edge.meters <= 0 ? 1 : Math.min(1, Math.max(0, meters / edge.meters));
  return [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t];
}
