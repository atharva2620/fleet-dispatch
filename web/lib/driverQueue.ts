export type QueueItem = {
  id:string;
  kind:"ping"|"status"|"offer";
  path:string;
  body:Record<string,unknown>;
};
const pending=new Map<string,Promise<void>>();
export function driverQueue(driverId:string|null){
  const key="fleet:queue:v2:"+driverId;
  const read=():QueueItem[]=>JSON.parse(localStorage.getItem(key)??"[]");
  const write=(items:QueueItem[])=>localStorage.setItem(key,JSON.stringify(items));
  const failure=key+":rejected";
  function rejected(){return localStorage.getItem(failure);}
  function dismiss(){localStorage.removeItem(failure);}
  async function drain(){
    while(driverId && navigator.onLine){
      const item=read()[0];
      if(!item)return;
      let response:Response;
      try{
        response=await fetch(item.path,{method:"POST",credentials:"include",
          headers:{"Content-Type":"application/json"},
          body:JSON.stringify({...item.body,expectedDriverId:driverId}),signal:AbortSignal.timeout(12000)});
      }catch{return;}
      if(response.status===401){window.dispatchEvent(new Event("fleet:unauthorized"));return;}
      if(response.status===403 || response.status===429 || response.status>=500)return;
      if(!response.ok){
        const error=await response.json().catch(()=>({}));
        localStorage.setItem(failure,error.error || "An update was rejected. Check the current assignment.");
      }
      // Never overwrite items appended while the request was in flight.
      write(read().filter(row=>row.id!==item.id));
    }
  }
  async function locked(task:()=>Promise<void>):Promise<void>{
    if(navigator.locks)await navigator.locks.request(key,task);else await task();
  }
  async function flushQueue(){
    if(!driverId || !navigator.onLine)return;
    const previous=pending.get(key);
    if(previous)return previous;
    const job=locked(drain).finally(()=>pending.delete(key));
    pending.set(key,job);
    return job;
  }
  async function sendOrQueue(kind:QueueItem["kind"],path:string,body:QueueItem["body"]){
    if(!driverId)throw new Error("Choose a driver before sending an update.");
    const item={kind,path,body,id:crypto.randomUUID?.()??Date.now()+"-"+Math.random()};
    write([...read(),item]);
    await flushQueue();
    return {queued:read().some(row=>row.id===item.id)};
  }
  return {sendOrQueue,flushQueue,queueLength:()=>read().length,rejected,dismiss};
}
