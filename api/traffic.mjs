import {dailyBudget} from '../lib/budget.mjs'
const reserve=dailyBudget('traffic')
import {gunzipSync} from 'node:zlib'

const origins=new Set(['https://ttnb-wd.github.io','https://nearby-routing-ttndwd.vercel.app'])
const clients=new Map()
const maxBytes=1024*1024
let minuteEnd=0,minuteCount=0,dayEnd=0,dayCount=0

// These caps apply to a single warm instance. Only the short-lived IP
// counter is client-specific. Never retain tile coordinates or responses.
function admit(headers,now) {
  if (now>=minuteEnd) {minuteEnd=now+60000;minuteCount=0}
  if (now>=dayEnd) {dayEnd=now+86400000;dayCount=0}
  for (const [ip,record] of clients) if (record.until<=now) clients.delete(ip)
  const ip=String(headers['x-real-ip']||headers['x-forwarded-for']||'unknown').split(',')[0].trim().slice(0,64)
  const record=clients.get(ip)||{until:now+60000,count:0}
  if (minuteCount>=60||dayCount>=600||record.count>=15) return false
  minuteCount++
  dayCount++
  record.count++
  clients.set(ip,record)
  return true
}

const coordinate=v=>Number.isInteger(v)&&v>=0&&v<8192

async function readTile(response) {
  const mime=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (mime && !['application/x-protobuf','application/vnd.mapbox-vector-tile','application/octet-stream',
    'application/protobuf','application/gzip','application/x-gzip','binary/octet-stream'].includes(mime)) throw Error()
  if (Number(response.headers.get('content-length'))>maxBytes) throw Error()
  const parts=[]
  let length=0
  if (response.body) {
    for await (const part of response.body) {
      length+=part.length
      if (length>maxBytes) throw Error()
      parts.push(part)
    }
  }
  const bytes=Buffer.concat(parts,length)
  // Fetch normally decodes content-encoding already. Some tile responses
  // contain raw gzip bytes instead, so inspect the data before decompressing.
  return bytes[0]===0x1f&&bytes[1]===0x8b
    ? gunzipSync(bytes,{maxOutputLength:maxBytes}) : bytes
}

// A vector tile is a sequence of length-delimited Layer messages (field 3).
// Check the envelope as well as the MIME type before forwarding any bytes.
function validEnvelope(bytes) {
  let i=0
  while (i<bytes.length) {
    if (bytes[i++]!==0x1a) return false
    let n=0,shift=0,b
    do {
      if (shift>21 || i>=bytes.length) return false
      b=bytes[i++]
      n+=(b&127)<<shift
      shift+=7
    } while (b&128)
    if (!n || i+n>bytes.length) return false
    i+=n
  }
  return true
}

export default function handler(req,res){return handle(req,res,reserve)}

export async function handle(req,res,take) {
  res.setHeader('Cache-Control','private, no-store, max-age=0')
  res.setHeader('Vary','Origin')
  res.setHeader('X-Content-Type-Options','nosniff')
  const done=status=>res.status(status).end()
  const origin=req.headers.origin
  if (!origins.has(origin)) return done(403)
  res.setHeader('Access-Control-Allow-Origin',origin)
  res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers','Content-Type')
  res.setHeader('Access-Control-Max-Age','3600')
  if (req.method==='OPTIONS') return done(204)
  if (req.method!=='POST') return done(405)
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return done(415)
  if (Number(req.headers['content-length'])>128) return done(413)
  let body
  try {body=req.body} catch {return done(400)}
  if (!body || Object.keys(body).length!==2 || !Object.hasOwn(body,'x') || !Object.hasOwn(body,'y') ||
      !coordinate(body.x) || !coordinate(body.y)) return done(400)
  const token=process.env.MAPBOX_PUBLIC_TOKEN?.trim()
  if (!token?.startsWith('pk.') || token.length<=3) return done(503)
  if (!admit(req.headers,Date.now())) return done(429)
  if(!await take())return done(429)
  try {
    const url=new URL('https://api.mapbox.com/v4/mapbox.mapbox-traffic-v1/13/'+body.x+'/'+body.y+'.vector.pbf')
    url.searchParams.set('access_token',token)
    const response=await fetch(url,{cache:'no-store',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(9000)})
    if (response.status===204||response.status===404) return done(204)
    if (response.status!==200) return done(response.status===429?429:502)
    const tile=await readTile(response)
    if (!tile.length) return done(204)
    if (!validEnvelope(tile)||tile.includes(token)) return done(502)
    res.setHeader('Content-Type','application/x-protobuf')
    return res.status(200).end(tile)
  } catch {return done(502)}
}
