import {head,put,BlobNotFoundError,BlobPreconditionFailedError} from '@vercel/blob'

// A worker must claim a batch before making any upstream request. Each byte
// represents 40 reserved calls. A cold start forfeits unused calls. No user,
// position, search or route data is stored. All production instances share
// these two daily tallies, including during rolling deployments.
const limits={route:24,traffic:16}
const batch=40
const store={head,put}
export function dailyBudget(service,io=store,clock=Date.now){
  if(!Object.hasOwn(limits,service))throw Error('Unknown service')
  let day,remaining=0,retryAfter=0,warm=false
  let queue=Promise.resolve()
  async function claim(key) {
    const signal=AbortSignal.timeout(2800)
    for(let attempt=0;attempt<2;attempt++){
      let previous
      try {previous=await io.head(key,{abortSignal:signal})}
      catch(error){if(!(error instanceof BlobNotFoundError))throw error}
      if(previous&&(!previous.etag||!Number.isInteger(previous.size)||previous.size<1))throw Error()
      const size=previous?.size??0
      if(size>=limits[service])return false
      // Preserve 40 calls/byte across versions. A new directions worker
      // shouldn't strand 80 calls after a single drive. Only combine blocks
      // after this worker has actually used its first one that day.
      const units=Math.min(size<4||(service==='route'&&!warm)?1:2,limits[service]-size)
      try{
        await io.put(key,'x'.repeat(size+units),{access:'private',addRandomSuffix:false,
          allowOverwrite:!!previous,...(previous?{ifMatch:previous.etag}:{}),abortSignal:signal})
        return units
      }catch(error){
        if(!(error instanceof BlobPreconditionFailedError))throw error
      }
    }
    throw Error()
  }
  async function take(){
    const now=clock()
    const date=new Date(now).toISOString().slice(0,10)
    if(day!==date){day=date;remaining=0;retryAfter=0;warm=false}
    if(now<retryAfter)return false
    if(!remaining){
      try{
        const units=await claim('usage/'+service+'-'+day+'.txt')
        if(!units){
          retryAfter=Infinity
          return false
        }
        if(new Date(clock()).toISOString().slice(0,10)!==day)return false
        remaining=batch*units
        warm=true
      }catch{retryAfter=clock()+15000;return false}
    }
    remaining--
    return true
  }
  return ()=>{
    queue=queue.then(take).catch(()=>false)
    return queue
  }
}
