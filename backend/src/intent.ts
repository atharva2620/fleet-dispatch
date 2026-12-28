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

// Reworded desk questions, matched to the closest example rather than to fixed phrases.
const topics: Record<string, string[]> = {
  "Which orders should I prioritize?": ["what should i handle first", "what do i do next", "which job matters most", "where should i start", "most important order right now", "what is on fire"],
  "Which driver is the best choice?": ["who should take this order", "pick a driver for me", "who do i send", "whom should i give this to", "which rider fits this job"],
  "Optimize assignments for all pending orders": ["plan all the waiting jobs", "sort out every open order", "match riders with orders", "make an assignment plan", "distribute the pending work"],
  "Which zone will face a driver shortage?": ["do we have enough drivers", "are we understaffed", "where do we need more riders", "which area is running low on drivers", "is coverage thin anywhere"],
  "How many orders are likely to be delayed in the next hour?": ["what will go wrong soon", "which jobs are going to slip", "upcoming delays", "are we going to fall behind"],
  "Who is the best performing driver today?": ["who did the most today", "star rider today", "who is doing well", "driver leaderboard", "who completed the most jobs"],
  "What is the average delivery time?": ["how fast are we delivering", "typical time to deliver", "how quick are our deliveries", "usual delivery duration"],
  "Which driver has rejected the most assignments?": ["who turned down offers", "who keeps saying no", "who refuses jobs", "drivers not accepting offers"],
  "Compare today with yesterday": ["are we doing better than before", "day over day trend", "how does today compare", "is today worse than the previous day"],
  "Which orders are affected by the latest voice note?": ["what did the driver just say", "any new message from drivers", "what was the last message", "read me the newest report"],
  "How many minutes of delay were reported today?": ["how much time did we lose", "time lost on the road today", "total holdup today"],
  "Suggest alternative drivers for breakdowns": ["whose bike failed", "any vehicle trouble", "bike problem on the road", "stuck vehicle"],
};
const filler = new Set("a an the is are was were be do does did i we me my our you it to of in on at for with and or any there have has this that please now right just which what who how will can should".split(" "));
const bag = (text: string) => [...new Set((text.toLowerCase().match(/[a-z]+/g) ?? []).filter((word) => !filler.has(word)).map((word) => word.replace(/^riders?$/, "driver").replace(/(?:ing|ed|es|s)$/, "")))];
const examples = Object.entries(topics).flatMap(([meaning, phrases]) => [meaning, ...phrases].map((phrase) => ({ meaning, terms: bag(phrase) })));
const rarity = (word: string) => Math.log(1 + examples.length / (1 + examples.filter((row) => row.terms.includes(word)).length));
export function closestTopic(question: string): string | null {
  const asked = bag(question);
  const total = (terms: string[]) => terms.reduce((sum, word) => sum + rarity(word), 0);
  const best = examples.map((row) => {
    const shared = row.terms.filter((word) => asked.includes(word));
    return { meaning: row.meaning, score: (2 * total(shared)) / (total(asked) + total(row.terms) || 1) };
  }).sort((a, b) => b.score - a.score)[0];
  return best.score >= 0.6 ? best.meaning : null;
}
