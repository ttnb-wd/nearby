import {get,put,BlobPreconditionFailedError} from '@vercel/blob'

// The same private ledger spans workers, releases and month changes. Never
// expire this object or change its path when shipping a new app version.
const key='usage/nearby-navigation.json'
const monthly=1000
const store={get,put}
const pacific=new Intl.DateTimeFormat('en-US',{
  timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'
})
function date(ms){
  const parts=Object.fromEntries(pacific.formatToParts(ms).map(({type,value})=>[type,value]))
  return parts.year+'-'+parts.month+'-'+parts.day
}

function settings(env){
  const {NEARBY_NAV_ENABLED:enabled,NEARBY_NAV_FIRST_MONTH:first,
    NEARBY_NAV_PRIOR_USAGE:prior,NEARBY_NAV_DAILY_LIMIT:limit}=env
  if(enabled!=='true'||typeof first!=='string'||!/^20\d\d-(0[1-9]|1[0-2])$/.test(first)||
    typeof prior!=='string'||!/^(0|[1-9]\d{0,2}|1000)$/.test(prior)||
    typeof limit!=='string'||!/^([1-9]|[12]\d|3[0-2])$/.test(limit))return null
  return {first,prior:Number(prior),daily:Number(limit)}
}

function validLedger(row,config,day){
  if(!row||Object.keys(row).length!==5||row.first!==config.first||row.prior!==config.prior||
    typeof row.day!=='string'||!/^20\d\d-\d\d-\d\d$/.test(row.day)||row.day>day||
    row.day.slice(0,7)<config.first||new Date(row.day).toISOString().slice(0,10)!==row.day)return false
  const prior=row.day.slice(0,7)===config.first?config.prior:0
  const daysBefore=Number(row.day.slice(-2))-1
  return Number.isInteger(row.today)&&row.today>=1&&row.today<=32&&
    Number.isInteger(row.used)&&row.used<=monthly&&row.used>=prior+row.today&&
    row.used<=prior+daysBefore*32+row.today
}

// No local grants. A conflict rereads the latest counters, and any uncertainty
// (even a lost response after a successful write) forfeits the reservation.
export function navBudget(io=store,clock=Date.now,env=process.env){
  let exhaustedDay,unavailableUntil=0
  return async function reserve(){
    const started=clock()
    try{
      const config=settings(env)
      if(!config||!Number.isSafeInteger(started)||started<unavailableUntil)return 503
      const day=date(started),month=day.slice(0,7)
      if(month<config.first)return 503
      // Skip the final minute of *each* Pacific day, including DST changes.
      const safe=ms=>ms>=started&&ms-started<5000&&date(ms+60000)===day
      if(!safe(started))return 503
      if(day===exhaustedDay)return 429
      const abortSignal=AbortSignal.timeout(4500)
      for(let attempt=0;attempt<3;attempt++){
        const old=await io.get(key,{access:'private',useCache:false,abortSignal})
        const {first,prior,daily}=config
        let used=month===first?prior:0,today=0,etag
        if(old===null){
          // Only an explicitly initialized billing month may start a ledger.
          if(month!==first)throw Error()
        }else{
          const blob=old.blob
          if(old.statusCode!==200||blob?.pathname!==key||!Number.isInteger(blob.size)||
            blob.size<1||blob.size>512||typeof blob.etag!=='string'||!blob.etag.trim())throw Error()
          const text=await new Response(old.stream).text()
          const row=JSON.parse(text)
          if(Buffer.byteLength(text)!==blob.size||!validLedger(row,config,day))throw Error()
          etag=blob.etag
          if(row.day.slice(0,7)===month)used=row.used
          if(row.day===day)today=row.today
        }
        if(used>=monthly||today>=daily){exhaustedDay=day;return 429}
        if(!safe(clock())||abortSignal.aborted)return 503
        const body=JSON.stringify({first,prior,day,used:used+1,today:today+1})
        try{
          const saved=await io.put(key,body,{access:'private',addRandomSuffix:false,
            contentType:'application/json',allowOverwrite:!!etag,...(etag?{ifMatch:etag}:{}),abortSignal})
          if(saved?.pathname!==key||typeof saved.etag!=='string'||!saved.etag.trim()||
            saved.etag===etag||!safe(clock())||abortSignal.aborted)throw Error()
        }catch(error){
          if(error instanceof BlobPreconditionFailedError)continue
          throw error
        }
        const remaining=monthly-used-1
        const remainingToday=Math.min(remaining,daily-today-1)
        if(!remainingToday)exhaustedDay=day
        return {remaining,remainingToday}
      }
      throw Error()
    }catch{
      unavailableUntil=started+15000
      return 503
    }
  }
}
