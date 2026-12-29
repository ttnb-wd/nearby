// One explicit, map-free driving-time lookup. Keep the trip out of URLs,
// logs and persistent storage. No route geometry or map pins are returned.
const origins=new Set(['https://ttnb-wd.github.io','https://nearby-routing-ttndwd.vercel.app'])
const errors=new Map([['Invalid',400],['Location',422],['NoTraffic',422],['Busy',429],['Unavailable',503]])
const deployment=/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{1,256}\/exec$/
const maxInput=2048
const maxOutput=65536
const clients=new Map()
let minuteEnd=0,total=0

// Short-lived limits on each worker. The script also needs its own global
// quota guard because independent instances cannot share these counters.
function admit(headers,now){
  if(now>=minuteEnd){
    total=0
    minuteEnd=now+60000
  }
  for(const [ip,record] of clients)if(record.until<=now)clients.delete(ip)
  const addr=String(headers['x-real-ip']||headers['x-forwarded-for']||'').split(',')[0].trim()
  const ip=/^[0-9A-Fa-f:.]{2,64}$/.test(addr)?addr:'unknown'
  const record=clients.get(ip)||{until:now+60000,count:0}
  if(record.count>=6||total>=24)return false
  record.count++
  clients.set(ip,record)
  total++
  return true
}

const plain=(s,limit)=>typeof s==='string'&&s.length<=limit&&!/[\u0000-\u001f\u007f-\u009f<>]/u.test(s)
const address=v=>plain(v,512)&&!!v.trim()
function place(v){
  if(Array.isArray(v))return v.length===2&&Number.isFinite(v[0])&&Math.abs(v[0])<=90&&
    Number.isFinite(v[1])&&Math.abs(v[1])<=180
  return plain(v,160)&&!!v.trim()&&!/(?:\/\/|www\.|(?:https?|data|javascript|file|ftp):)/i.test(v)
}

function validRoute(r){
  return r&&Object.keys(r).length===7&&address(r.from)&&address(r.to)&&plain(r.via,512)&&
    Number.isSafeInteger(r.metres)&&r.metres>0&&r.metres<=50000000&&
    Number.isSafeInteger(r.seconds)&&r.seconds>0&&r.seconds<=60*86400&&
    plain(r.copyrights,1024)&&Array.isArray(r.warnings)&&r.warnings.length<=16&&
    r.warnings.every(w=>plain(w,1024))
}

async function readJson(response){
  if(response.status!==200||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||'')||
    Number(response.headers.get('content-length'))>maxOutput){
    await response.body?.cancel()
    return null
  }
  // Bound the decoded stream even when Content-Length is absent or compressed.
  let size=0
  const chunks=[]
  for await(const chunk of response.body){
    size+=chunk.length
    if(size>maxOutput)return null
    chunks.push(chunk)
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))
}

async function lookup(url,body){
  const options={signal:AbortSignal.timeout(12000),cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'}
  let response=await fetch(url,{...options,method:'POST',body,redirect:'manual',
    headers:{'Content-Type':'application/json',Accept:'application/json'}})
  // Apps Script ContentService redirects to a one-use response URL. Never
  // forward the input, cookies, auth or any headers from the original caller.
  if(response.status===302||response.status===303){
    await response.body?.cancel()
    const location=response.headers.get('location')
    if(!location||location.length>8192||!location.startsWith('https://script.googleusercontent.com/'))return null
    const target=new URL(location)
    if(target.origin!=='https://script.googleusercontent.com'||target.username||target.password||target.hash)return null
    response=await fetch(target,{...options,method:'GET',redirect:'error',headers:{Accept:'application/json'}})
  }
  if(response.status===429){
    await response.body?.cancel()
    return {code:'Busy'}
  }
  return readJson(response)
}

export default async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store, max-age=0')
  res.setHeader('Vary','Origin')
  res.setHeader('X-Content-Type-Options','nosniff')
  const fail=(status,code='Unavailable')=>res.status(status).json({code})
  const origin=req.headers.origin
  if(!origins.has(origin))return fail(403)
  res.setHeader('Access-Control-Allow-Origin',origin)
  res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers','Content-Type')
  if(req.method==='OPTIONS')return res.status(204).end()
  if(req.method!=='POST')return fail(405,'Invalid')
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return fail(415,'Invalid')
  if(Number(req.headers['content-length'])>maxInput)return fail(413,'Invalid')
  let payload
  try{
    const input=req.body
    if(!input||Object.keys(input).length!==2||!place(input.from)||!place(input.to))return fail(400,'Invalid')
    const from=typeof input.from==='string'?input.from.trim():input.from
    const to=typeof input.to==='string'?input.to.trim():input.to
    if(JSON.stringify(from)===JSON.stringify(to))return fail(400,'Invalid')
    payload=JSON.stringify({from,to})
    if(Buffer.byteLength(payload)>maxInput)return fail(413,'Invalid')
  }catch{return fail(400,'Invalid')}
  const url=process.env.NEARBY_TIME_SERVICE?.trim()
  if(!deployment.test(url))return fail(503)
  const start=Date.now()
  if(!admit(req.headers,start))return fail(429,'Busy')
  try{
    const data=await lookup(url,payload)
    if(data&&Object.keys(data).length===1&&errors.has(data.code))return fail(errors.get(data.code),data.code)
    if(!data||Object.keys(data).length!==2||!Number.isSafeInteger(data.checkedAt)||
      data.checkedAt<start-10000||data.checkedAt>Date.now()+10000||
      !Array.isArray(data.routes)||!data.routes.length||data.routes.length>3||
      !data.routes.every(validRoute))return fail(502)
    return res.status(200).json(data)
  }catch{return fail(502)}
}
