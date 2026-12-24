import {setTimeout as sleep} from 'node:timers/promises';

// A single request-start clock across the main loop, both board workers
// and independent prices. A held position gets the next free slot.
export class RpcGate{
  constructor({clock=Date.now,wait=sleep,request=fetch,enabled=()=>true}={}){
    this.clock=clock;this.wait=wait;this.request=request;this.enabled=enabled;
    this.next=0;this.retry=0;this.queue=[];this.pending=false;
  }
  fetcher(priority){
    return (url,opts)=>new Promise((resolve,reject)=>{
      this.queue.push({priority,url,opts,resolve,reject});
      if(!this.pending)void this.drain();
    });
  }
  async drain(){
    this.pending=true;
    try{
      while(this.queue.length){
        const delay=this.next-this.clock();
        if(delay>0){await this.wait(delay);continue;}
        this.queue.sort((a,b)=>b.priority-a.priority);
        const job=this.queue.shift();
        if(!this.enabled()||this.clock()<this.retry||job.opts.signal?.aborted){
          job.reject(Error('RPC paused'));continue;
        }
        this.next=this.clock()+350;
        this.send(job).then(job.resolve,job.reject);
      }
    }finally{this.pending=false;}
  }
  async send({url,opts}){
    const res=await this.request(url,opts);
    if(res.status===403||res.status===429){
      const delay=Number(res.headers?.get('retry-after'));
      this.retry=Math.max(this.retry,this.clock()+Math.max(60000,Number.isFinite(delay)?delay*1000:0));
    }
    return res;
  }
}

// Two additional workers drain only the fresh board. The normal scheduler
// retains its own lane for positions and the creation stream.
export class ScanPool{
  active=new Set();
  workers=0;
  constructor({take,run,enabled,onError}){
    Object.assign(this,{take,run,enabled,onError});
  }
  async inspect(c){
    if(this.active.has(c.mint))return;
    this.active.add(c.mint);
    try{await this.run(c);}
    finally{this.active.delete(c.mint);}
  }
  fill(){
    while(this.workers<2&&this.enabled()){
      const c=this.take();
      if(!c)break;
      this.workers++;
      void this.inspect(c).catch(this.onError).finally(()=>{
        this.workers--;
        this.fill();
      });
    }
  }
}
