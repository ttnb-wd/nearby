import {navBudget} from '../lib/nav-budget.mjs'

// Native Android only. The nonce correlates this one response with one
// immediate SDK call. It is not an authentication credential and is not saved.
export function permitHandler(reserve=navBudget(),clock=Date.now){
  // Anonymous worker-local burst guard, in addition to the shared ledger.
  let after=0,windowEnd=0,count=0
  return async function handler(req,res){
    res.setHeader('Cache-Control','private, no-store, max-age=0')
    res.setHeader('X-Content-Type-Options','nosniff')
    const fail=status=>res.status(status).end()
    if(req.method!=='POST')return fail(405)
    let nonce
    try{
      const body=req.body
      if(req.headers.origin!==undefined||!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||'')||
        Number(req.headers['content-length'])>128||!body||Object.keys(body).length!==1||
        !Object.hasOwn(body,'nonce')||typeof body.nonce!=='string'||!/^[a-f0-9]{32}$/.test(body.nonce))return fail(400)
      nonce=body.nonce
    }catch{return fail(400)}
    const now=clock()
    if(now>=windowEnd){windowEnd=now+60000;count=0}
    if(now<after||count>=6)return fail(429)
    after=now+1500
    count++
    try{
      const slot=await reserve()
      if(slot===429)return fail(429)
      if(!Number.isInteger(slot?.remaining)||slot.remaining<0||slot.remaining>=1000||
        !Number.isInteger(slot.remainingToday)||slot.remainingToday<0||
        slot.remainingToday>Math.min(slot.remaining,31))return fail(503)
      return res.status(200).json({nonce,remaining:slot.remaining,remainingToday:slot.remainingToday})
    }catch{return fail(503)}
  }
}

export default permitHandler()
