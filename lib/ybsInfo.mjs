import {platformName} from './pinLink.mjs'
import {distance} from './engine/places.js'
import {findBuses} from './engine/transit.js'
import {placeDetails,readCatalogFile} from './placeIndex.mjs'

const indexes=new WeakMap()
const unavailable=()=>{throw Error('Current YBS index unavailable')}
const label=s=>typeof s==='string'&&s.length<=120&&s.trim()&&!/\p{Cc}/u.test(s)
const osmId=s=>typeof s==='string'&&/^(?:node|way|relation)\/[1-9]\d{0,14}$/.test(s)
const publicPlace=({id,name,nameLocal,lat,lon})=>({id,name:platformName(name),...(nameLocal?{nameLocal}:{}),lat,lon})
const validPlace=p=>osmId(p?.id)&&label(p.name)&&(p.nameLocal===undefined||label(p.nameLocal))&&
  Number.isFinite(p.lat)&&p.lat>=9&&p.lat<=29&&Number.isFinite(p.lon)&&p.lon>=92&&p.lon<=102
const normalize=s=>s.normalize('NFKC').trim().toLowerCase().replace(/[၀-၉]/g,c=>String(c.charCodeAt(0)-0x1040))
  .replace(/စျေး/g,'ဈေး')
const stopName=s=>normalize(s).replace(/[^\p{L}\p{M}\p{N}]/gu,'')
  .replace(/(?:busstops?|(?:ဘတ်စ်)?(?:ကား)?မှတ်တိုင်(?:များ)?)$/u,'')

// A name may refer to several physical platforms. Only the directed relation
// membership of this exact node supplies line numbers, never its name tag.
function network(data){
  if(indexes.has(data))return indexes.get(data)
  if(!Array.isArray(data.stops)||!data.stops.length||data.stops.length>20000||
     !Array.isArray(data.routes)||!data.routes.length||data.routes.length>5000)unavailable()
  const byId=new Map()
  const platforms=data.stops.map(p=>{
    if(!validPlace(p)||!p.id.startsWith('node/')||byId.has(p.id)||p.category!=='bus_stop')unavailable()
    const place=publicPlace(p)
    byId.set(p.id,place)
    return {place,names:[p.name,p.nameLocal].filter(Boolean).map(stopName),lines:[]}
  })
  const sections=new Map(),routes=new Map()
  let count=0
  for(const r of data.routes){
    if(typeof r?.ref!=='string'||!/^\d{1,4}$/.test(r.ref)||!label(r.headsign)||
       !Number.isSafeInteger(r.relationId)||r.relationId<=0||(r.variant!==undefined&&!label(r.variant))||
       !Array.isArray(r.stops)||r.stops.length<3||r.stops.length>500||
       new Set(r.stops).size!==r.stops.length)unavailable()
    count+=r.stops.length
    if(count>50000)unavailable()
    const {ref,headsign,relationId,variant}=r
    const section=(sections.get(relationId)||0)+1
    sections.set(relationId,section)
    const line={ref,headsign,relationId,...(variant?{variant}:{}),section,sectionSize:r.stops.length}
    if(!routes.has(ref))routes.set(ref,[])
    // The feed splits gaps and changes of order. Reset positions even if the
    // next fragment has the same relation ID, route number and destination.
    for(const [i,index] of r.stops.entries()){
      if(!Number.isSafeInteger(index)||!platforms[index]||
         (i&&distance(data.stops[r.stops[i-1]],data.stops[index])>2410))unavailable()
      const platform=platforms[index]
      const service={...line,position:i+1}
      platform.lines.push(service)
      routes.get(ref).push({platform,service})
    }
  }
  const result={platforms,routes,byId}
  indexes.set(data,result)
  return result
}

async function current(read){
  const file=await read('yangon-transit.json')
  const age=Date.now()-Date.parse(file?.dataAsOf)
  if(!file?.data||!['daily','build'].includes(file.via)||file.dataAsOf!==file.data.dataAsOf||
     !Number.isFinite(age)||age< -300000||age>48*3600000)unavailable()
  const meta={dataAsOf:file.dataAsOf,via:file.via,attribution:'© OpenStreetMap contributors',
    attributionUrl:'https://www.openstreetmap.org/copyright',license:'ODbL 1.0',
    coverage:'Partial mapped Yangon YBS routes. Stops can be missing. No live arrivals, timetable or operating status.'}
  return {meta,data:file.data,...network(file.data)}
}

export async function busInfo({query,limit=8,offset=0}={},read=readCatalogFile){
  if(!Number.isSafeInteger(offset)||offset<0||offset>50000||!label(query)||!Number.isSafeInteger(limit)||limit<1||limit>20)throw Error('Invalid YBS search')
  const key=normalize(query)
  const number=key.match(/^(?:ybs|bus|route|ယာဉ်လိုင်း|လိုင်း)?[\s#-]*(\d{1,4})(?:\s*(?:လိုင်း|ကား))?$/u)?.[1]
  const name=stopName(query)
  if(!number&&(!name||name==='ybs'))throw Error('Enter a stop name or YBS route number')
  const {meta,platforms,routes}=await current(read)
  let total,stops
  if(number){
    const matches=routes.get(number)||[]
    total=matches.length
    stops=matches.slice(offset,offset+limit).map(({platform,service})=>({...platform.place,lines:[service]}))
    // A short list of stops can fit entirely inside the first direction.
    // Include the other mapped headsigns without joining their fragments.
    const directions=matches.filter(({service:s})=>s.section===1&&s.position===1)
    meta.directions=directions.slice(0,20).map(({service:{ref,relationId,headsign,variant}})=>({
      ref,relationId,headsign,...(variant?{variant}:{})
    }))
    if(directions.length>20)meta.directionsTruncated=true
  }else{
    const matches=[]
    for(const p of platforms){
      if(!p.lines.length||!p.names.some(s=>s.includes(name)))continue
      const rank=p.names.includes(name)?0:p.names.some(s=>s.startsWith(name))?1:2
      matches.push({p,rank})
    }
    total=matches.length
    stops=matches.sort((a,b)=>a.rank-b.rank).slice(offset,offset+limit).map(({p})=>({
      ...p.place,lines:p.lines.slice(0,20),...(p.lines.length>20?{linesTruncated:true}:{})
    }))
  }
  return {...meta,coverage:meta.coverage+' Positions are within each relation section.',
    total,offset,truncated:total>offset+stops.length,stops}
}

export async function planBus({fromId,toId}={},read=readCatalogFile,details=placeDetails){
  if(!osmId(fromId)||!osmId(toId)||fromId===toId)throw Error('Enter two different public OSM identifiers')
  const {meta,data,byId}=await current(read)
  async function resolve(id){
    if(byId.has(id))return byId.get(id)
    const result=await details({id})
    const place=result?.places?.[0]
    if(result?.status!=='ok'||!validPlace(place)||place.id!==id)throw Error('Public place unavailable')
    return publicPlace(place)
  }
  const [from,to]=await Promise.all([resolve(fromId),resolve(toId)])
  const itineraries=findBuses(data,from,to).slice(0,3).map(trip=>({
    walkStartMetres:Math.round(trip.walkStart),walkEndMetres:Math.round(trip.walkEnd),
    legs:trip.legs.map(({ref,headsign,relationId,variant,stops,from,to})=>({
      ref,headsign,relationId,...(variant?{variant}:{}),stopCount:stops.length,
      from:publicPlace(from),to:publicPlace(to)
    }))
  }))
  return {...meta,coverage:meta.coverage+' Walk distances are approximate straight lines to and from stops within 600 m. Stop counts include both endpoints.',
    from,to,itineraries}
}
