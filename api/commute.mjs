import {randomBytes,createHmac} from 'node:crypto'
import {get,put,BlobPreconditionFailedError} from '@vercel/blob'
import {peakAt,acceptingDrives} from '../lib/peak.mjs'
import {corridorReport} from '../lib/corridor.mjs'

const app=new Set(['https://nearby-routing-ttndwd.vercel.app','https://ttnb-wd.github.io'])
const names=corridorReport([],Date.now()).map(row=>row.name)
const store={get,put}
const bodyOK=b=>b&&Object.keys(b).length===3&&b.consent==='drive-v1'&&names.includes(b.road)&&
  Number.isInteger(b.seconds)&&b.seconds>=120&&b.seconds<=3600&&b.seconds%5===0

async function read(io,key) {
  const result=await io.get(key,{access:'private',useCache:false,abortSignal:AbortSignal.timeout(3000)})
  if(!result)return null
  if(result.statusCode!==200||!result.blob?.etag||result.blob.size>8000)throw Error('Unreadable report')
  const {salt,rows}=await new Response(result.stream).json()
  if(!Array.isArray(rows)||rows.length>12||typeof salt!=='string'||!/^[0-9a-f]{48}$/.test(salt))throw Error('Invalid report')
  return {salt,rows,etag:result.blob.etag}
}

export default function handler(req,res){return handle(req,res,store,Date.now,acceptingDrives)}
export async function handle(req,res,io,clock,enabled=false){
  res.setHeader('Cache-Control','private, no-store, max-age=0')
  res.setHeader('Vary','Origin')
  res.setHeader('X-Content-Type-Options','nosniff')
  const fail=status=>res.status(status).json({code:'Unavailable'})
  const origin=req.headers.origin
  if(origin&&!app.has(origin))return fail(403)
  if(origin){
    res.setHeader('Access-Control-Allow-Origin',origin)
    res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers','Content-Type')
  }
  if(req.method==='OPTIONS')return res.status(204).end()
  if(!['GET','POST'].includes(req.method))return fail(405)
  const now=clock(),peak=peakAt(now)
  const key='nearby-corridors/v1-'+peak+'.json'
  try{
    if(req.method==='GET'){
      const data=enabled&&peak?await read(io,key):null
      const at=clock()
      const rows=peak&&peak===peakAt(at)?data?.rows:[]
      return res.status(200).json({source:'Nearby drives v1',enabled,asOf:at,peak:peakAt(at),trips:corridorReport(rows,at)})
    }
    if(!enabled||!app.has(origin))return fail(403)
    const ip=req.headers['x-real-ip']
    if(typeof ip!=='string'||ip.length>64||!/^[a-f0-9.:]+$/i.test(ip))return fail(403)
    if(!/^application[/]json(?:;|$)/i.test(req.headers['content-type']||''))return fail(415)
    if(Number(req.headers['content-length'])>140||!bodyOK(req.body))return fail(400)
    if(!peak)return res.status(204).end()
    const {road,seconds}=req.body
    for(let retry=0;retry<3;retry++){
      const old=await read(io,key)
      const salt=old?.salt||randomBytes(24).toString('hex')
      const rows=old?.rows||[]
      // Rotate the deduplication salt for every peak. Never persist the IP,
      // device identifiers, GPS, user routes, or any routing-service output.
      const tag=createHmac('sha256',salt).update(ip).digest('hex').slice(0,24)
      if(rows.some(r=>r.tag===tag)||rows.filter(r=>r.road===road).length>=4||peak!==peakAt(clock()))
        return res.status(204).end()
      rows.push({road,seconds,tag,at:Math.floor(now/10000)*10000})
      try{
        await io.put(key,JSON.stringify({salt,rows}),{access:'private',addRandomSuffix:false,ttlDays:1,
          contentType:'application/json',allowOverwrite:!!old,...(old?{ifMatch:old.etag}:{}),
          abortSignal:AbortSignal.timeout(3500)})
        return res.status(204).end()
      }catch(e){if(!(e instanceof BlobPreconditionFailedError))throw e}
    }
    return fail(409)
  }catch{return fail(503)}
}
