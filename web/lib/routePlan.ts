export type Point=[number,number];
type Graph={nodes:Point[];edges:{a:number;b:number;meters:number}[]};
export function planner({nodes,edges}:Graph){
  const adj=nodes.map(()=>[] as [number,number][]);
  for(const {a,b,meters} of edges){adj[a].push([b,meters]);adj[b].push([a,meters]);}
  // Snap only to the central connected component of the simulator road network.
  const root=adj.reduce((best,row,i)=>row.length>adj[best].length?i:best,0);
  const reachable=new Set([root]);
  for(const u of reachable)for(const [v] of adj[u])reachable.add(v);
  function snap([lat,lng]:Point){
    let best=-1,delta=Infinity;
    for(const i of reachable){
      const d=(nodes[i][0]-lat)**2+(.95*(nodes[i][1]-lng))**2;
      if(d<delta){best=i;delta=d;}
    }
    if(best<0||delta>.015**2)throw Error("Outside road coverage");
    return best;
  }
  function leg(a:number,b:number){
    const dist=new Float64Array(nodes.length).fill(Infinity);
    const previous=new Int32Array(nodes.length).fill(-1);
    const queued=new Uint8Array(nodes.length);
    const queue=[a];dist[a]=0;
    for(let i=0;i<queue.length;i++){
      const u=queue[i];queued[u]=0;
      if(dist[u]>=dist[b])continue;
      for(const [v,m] of adj[u]){
        if(dist[v]<=dist[u]+m)continue;
        dist[v]=dist[u]+m;previous[v]=u;
        if(!queued[v]){queued[v]=1;queue.push(v);}
      }
    }
    const path:Point[]=[];
    for(let v=b;v!==-1;v=previous[v])path.push(nodes[v]);
    return {path:path.reverse(),meters:dist[b]};
  }
  return (points:Point[])=>{
    const ids=points.map(snap);
    const legs=ids.slice(1).map((id,i)=>leg(ids[i],id));
    return {points:legs.flatMap(l=>l.path),km:legs.reduce((sum,l)=>sum+l.meters,0)/1000};
  };
}
let load:Promise<ReturnType<typeof planner>>|undefined;
export async function plan(points:Point[]){
  load??=fetch("/pune-graph.json").then(res=>res.json()).then(planner).catch(e=>{load=undefined;throw e;});
  return (await load)(points);
}
