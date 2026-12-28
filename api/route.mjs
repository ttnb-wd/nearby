import {dailyBudget} from '../lib/budget.mjs'
const reserve=dailyBudget('route')
// This function accepts exactly one driving trip from the Nearby site.
// The upstream credential is available only in the production runtime.
const appOrigins=new Set(['https://ttnb-wd.github.io','https://nearby-routing-ttndwd.vercel.app'])
const clients=new Map()
const maxBody=512
function admit(req,time) {
  // Small, per-instance burst limit. Retain no trip data.
  for(const [key,record] of clients)if(record.until<=time)clients.delete(key)
  const ip=String(req.headers['x-real-ip']||req.headers['x-forwarded-for']||'unknown').split(',')[0]
  const record=clients.get(ip)||{count:0,until:time+60000}
  if(record.count>=15||clients.size>3000)return false
  record.count++
  clients.set(ip,record)
  return true
}

function valid(p){
  return Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<=85.051129
}
const encode=p=>p.map(v=>v.toFixed(6)).join(',')
const text=s=>typeof s==='string'?s.slice(0,160):''
const incidentTypes=new Set(['accident','congestion','construction','disabled_vehicle','lane_restriction',
  'mass_transit','miscellaneous','other_news','planned_event','road_closure','road_hazard','weather'])
function timestamp(value){
  if(typeof value!=='string'||value.length>40||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/.test(value))return NaN
  return Date.parse(value)
}

// Never forward upstream incident IDs, descriptions, URLs or other free text.
// Keep only reports already in effect on this leg, including point incidents.
function sanitizeIncidents(rows,count){
  if(!Array.isArray(rows))return []
  const now=Date.now(),reports=[]
  for(const row of rows.slice(0,128)){
    if(!incidentTypes.has(row?.type))continue
    const {type,geometry_index_start:start,geometry_index_end:end}=row
    if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<start||end>=count)continue
    const began=timestamp(row.start_time)
    const expires=row.end_time==null?null:timestamp(row.end_time)
    if(!(began<=now)||(expires!==null&&!(expires>now)))continue
    reports.push({type,geometry_index_start:start,geometry_index_end:end,
      start_time:new Date(began).toISOString(),end_time:expires===null?null:new Date(expires).toISOString()})
  }
  return reports.sort((a,b)=>a.geometry_index_start-b.geometry_index_start).slice(0,32)
}

// Only retain the flags and coordinates needed by the in-memory route.
// Intersections can be repeated at the boundary between adjacent steps.
function sanitizeJunctions(steps){
  const seen=new Set(),points=[]
  let inspected=0
  scan:for(const step of steps){
    if(!Array.isArray(step?.intersections))continue
    for(const hit of step.intersections){
      if(++inspected>50000)break scan
      if(!valid(hit?.location))continue
      const [lon,lat]=hit.location
      const add=type=>{
        const id=lon+','+lat+','+type
        if(seen.has(id)||points.length>=1024)return
        seen.add(id)
        points.push([lon,lat,type])
      }
      if(hit.traffic_signal===true)add('signal')
      if(hit.railway_crossing===true)add('crossing')
      if(points.length>=1024)break scan
    }
  }
  return points.length?points:undefined
}

function sanitize(route){
  if(!Array.isArray(route?.geometry?.coordinates)||route.geometry.coordinates.length<2||
    !route.geometry.coordinates.every(valid)||route.legs?.length!==1||!Array.isArray(route.legs[0].steps))return null
  const leg=route.legs[0]
  const steps=leg.steps.map(step=>{
    const turn=step.maneuver||{}
    if(!valid(turn.location))throw Error()
    return {distance:step.distance,name:text(step.name),ref:text(step.ref),rotary_name:text(step.rotary_name),
      duration:Number.isFinite(step.duration)&&step.duration>=0?step.duration:undefined,
      duration_typical:Number.isFinite(step.duration_typical)&&step.duration_typical>=0?step.duration_typical:undefined,
      maneuver:{location:turn.location,modifier:text(turn.modifier),type:text(turn.type),
        exit:turn.exit,bearing_after:turn.bearing_after}}
  })
  return {distance:route.distance,duration:route.duration,
    weight:Number.isFinite(route.weight)&&route.weight>=0?route.weight:undefined,
    duration_typical:route.duration_typical??leg.duration_typical,
    geometry:{type:'LineString',coordinates:route.geometry.coordinates},
    legs:[{steps,junctions:sanitizeJunctions(leg.steps),incidents:sanitizeIncidents(leg.incidents,route.geometry.coordinates.length),
      annotation:{congestion:leg.annotation?.congestion,duration:leg.annotation?.duration}}]}
}

export default function handler(req,res){return handle(req,res,reserve)}

export async function handle(req,res,take){
  res.setHeader('Cache-Control','private, no-store, max-age=0')
  res.setHeader('Vary','Origin')
  res.setHeader('X-Content-Type-Options','nosniff')
  const fail=status=>res.status(status).json({code:'Unavailable'})
  const appOrigin=req.headers.origin
  if(!appOrigins.has(appOrigin))return fail(403)
  res.setHeader('Access-Control-Allow-Origin',appOrigin)
  res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers','Content-Type')
  res.setHeader('Access-Control-Max-Age','3600')
  if(req.method==='OPTIONS')return res.status(204).end()
  if(req.method!=='POST')return fail(405)
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return fail(415)
  if(Number(req.headers['content-length'])>maxBody)return fail(413)
  const token=process.env.MAPBOX_PUBLIC_TOKEN?.trim()
  if(!token||!token.startsWith('pk.'))return fail(503)
  try{
    const body=req.body
    const directional=body&&Object.hasOwn(body,'heading')
    if(directional&&(!Number.isInteger(body.heading)||body.heading<0||body.heading>=360))return fail(400)
    if(!body||Object.keys(body).length!==(directional?3:2)||!valid(body.from)||!valid(body.to)||encode(body.from)===encode(body.to))return fail(400)
    if(!admit(req,Date.now()))return fail(429)
    if(!await take())return fail(429)
    const url=new URL('https://api.mapbox.com/directions/v5/mapbox/driving-traffic/'+encode(body.from)+';'+encode(body.to))
    url.search=new URLSearchParams({geometries:'geojson',overview:'full',steps:'true',alternatives:'true',annotations:'congestion,duration,closure',access_token:token})
    // Only a moving GPS fix supplies a bearing. Avoid snapping to the
    // opposite carriageway when requesting a fresh route.
    if(directional){
      url.searchParams.set('bearings',body.heading+',60;')
      url.searchParams.set('radiuses','45;unlimited')
    }
    const response=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(9000)})
    if(!response.ok)return fail(response.status===429?429:502)
    const data=await response.json()
    if(data.code!=='Ok'||!Array.isArray(data.routes))return fail(422)
    const routes=[]
    let closed=false
    for(const candidate of data.routes.slice(0,3)){
      try{
        if(candidate?.legs?.some(leg=>leg.closures?.length)){closed=true;continue}
        const route=sanitize(candidate)
        if(route&&route.duration>0&&route.distance>0)routes.push(route)
      }catch{/* A malformed alternative must not discard a valid route. */}
    }
    if(!routes.length&&closed)return res.status(200).json({code:'RoadClosed',routes:[]})
    if(!routes.length)return fail(422)
    let result=JSON.stringify({code:'Ok',routes})
    // Optional junctions must never displace route geometry or an alternative.
    if(Buffer.byteLength(result)>3700000&&routes.some(r=>r.legs[0].junctions)){
      for(const r of routes)delete r.legs[0].junctions
      result=JSON.stringify({code:'Ok',routes})
    }
    while(Buffer.byteLength(result)>3700000&&routes.length>1){
      routes.pop()
      result=JSON.stringify({code:'Ok',routes})
    }
    if(result.includes(token)||Buffer.byteLength(result)>3700000)return fail(502)
    res.setHeader('Content-Type','application/json; charset=utf-8')
    return res.status(200).end(result)
  }catch{return fail(502)}
}
