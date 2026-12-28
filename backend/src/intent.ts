// Nearest-centroid intent classifier. Train from bundled examples, never from private fleet data.
const samples = {
  board:["show the board","give me a fleet summary","what is happening right now","how many orders are open","summarize the shift","show dispatch overview"],
  free:["which drivers are available","free drivers","who can take a delivery","who is idle","spare capacity","how many drivers are free"],
  late:["which orders are late","overdue deliveries","what needs attention","show delayed orders","past due jobs"],
  deadline:["which drivers will miss a deadline","who is at risk","which drivers might arrive late","deadline risk","who will miss their delivery window"],
  signal:["which drivers have stale gps","lost signal","missing location updates","drivers with old gps","whose signal dropped"],
  waiting:["unassigned orders","waiting for a driver","which deliveries need a driver","orders without drivers","unallocated jobs"]
};
const tokens=(s:string)=>s.toLowerCase().match(/[a-z]+/g)?.filter(w=>!["which","what","who","a","the","are","in","is","of","how","many","me","show","will","their"].includes(w))??[];
const classes=Object.entries(samples).map(([label,examples])=>({label,terms:examples.flatMap(tokens)}));
const vocab=new Set(classes.flatMap(c=>c.terms));
function vector(words:string[]){
  const counts=new Map<string,number>();
  for(const w of words)counts.set(w,(counts.get(w)??0)+1);
  for(const [w,n] of counts){
    const weight=1+Math.log((classes.length+1)/(1+classes.filter(c=>c.terms.includes(w)).length));
    counts.set(w,Math.sqrt(n)*weight);
  }
  const norm=Math.hypot(...counts.values())||1;
  return new Map([...counts].map(([w,n])=>[w,n/norm]));
}
const centers=classes.map(c=>({label:c.label,weights:vector(c.terms)}));
export function classify(question:string){
  const words=tokens(question);
  if(words.filter(w=>vocab.has(w)).length<words.length/2)return null;
  const query=vector(words);
  const scores=centers.map(({label,weights})=>({label,score:[...query].reduce((sum,[w,n])=>sum+n*(weights.get(w)??0),0)})).sort((a,b)=>b.score-a.score);
  return scores[0].score>=.31 && scores[0].score-scores[1].score>.07?scores[0].label:null;
}
