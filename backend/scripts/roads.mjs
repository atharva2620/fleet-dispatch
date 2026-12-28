import { readFileSync } from "node:fs";
const {nodes, edges} = JSON.parse(readFileSync(new URL("../../simulator/data/pune-graph.json", import.meta.url)));
function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// Use the simulator's undirected road network. Restrict the fixture to reachable stops.
const adj = nodes.map(() => []);
for (const {a,b,meters} of edges) {
  adj[a].push([b,meters]);
  adj[b].push([a,meters]);
}
function routes(start) {
  const dist = new Float64Array(nodes.length).fill(Infinity);
  const queued = new Uint8Array(nodes.length);
  const queue = [start];
  dist[start] = 0;
  for (let i=0; i<queue.length; i++) {
    const u = queue[i];
    queued[u] = 0;
    for (const [v,m] of adj[u]) {
      if (dist[u]+m >= dist[v]) continue;
      dist[v] = dist[u]+m;
      if (!queued[v]) queue.push(v);
      queued[v] = 1;
    }
  }
  return dist;
}
const central = nodes.map((_,i)=>i).sort((a,b)=>adj[b].length-adj[a].length)[0];
const reachable = routes(central);
const stops = nodes.map((_,i)=>i).filter(i=>Number.isFinite(reachable[i]));
export { nodes, stops, routes, mulberry32 };
