import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chooseCatalog} from './engine/catalog.js'
import {categoryForQuery,inDistrict,matchesCategory,parseAreaQuery,resolveDistrict} from './engine/areaSearch.js'
import {combineExtracts,distance,normalName} from './engine/places.js'
import {searchRecords} from './engine/placeSearch.js'

const base='https://raw.githubusercontent.com/ttnb-wd/nearby/map-data/'
const types=/^(?:bus-stops|myanmar-towns|yangon(?:-search|-streets|-transit)?|mm-(?:venues|other|roads)-\d{1,2})\.json$/
const placeId=/^(?:node|way|relation)\/[1-9]\d{0,14}$/
const transit='yangon-transit.json'
const core=['yangon.json','yangon-search.json','yangon-streets.json','bus-stops.json','myanmar-towns.json',
  'mm-venues-0.json','mm-other-0.json','mm-roads-0.json']
const expiry=(file,item)=>Date.parse(item.dataAsOf)+(file.startsWith('mm-')?72:48)*3600000
const text=value=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,' ')
  .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g,'').trim().slice(0,256):''

// A fixed public data URL only. Search text and requested IDs stay here.
async function download(file,signal,bytes){
  const r=await fetch(base+file,{redirect:'error',signal,credentials:'omit',cache:'no-store'})
  if(!r.ok||!r.body)return null
  let size=0
  const chunks=[]
  for await(const part of r.body){
    size+=part.length
    if(size>bytes)return null
    chunks.push(part)
  }
  return Buffer.concat(chunks)
}

async function bundled(){
  for(const dir of ['data','dist/data','public/data','../public/data']){
    try{
      const catalog=JSON.parse(await readFile(join(process.cwd(),dir,'catalog.json'),'utf8'))
      if(catalog?.version===1)return {dir,catalog}
    }catch{ /* Deployment and development use different data roots. */ }
  }
  return {}
}

let active,checking
const loaded=new Map()
async function refresh(){
  const [build,remote]=await Promise.all([
    bundled(),download('catalog.json',AbortSignal.timeout(2500),65536).then(b=>JSON.parse(b)).catch(()=>null)
  ])
  const now=Date.now(),local=chooseCatalog(build.catalog,null,now)
  const selected=chooseCatalog(build.catalog,remote,now)
  // Retain a fresher, successfully read daily file during a temporary outage.
  for(const [file,old] of loaded){
    const item=old.item
    if(expiry(file,item)<=now){loaded.delete(file);continue}
    if(item.via==='daily'&&(!selected[file]||Date.parse(selected[file].dataAsOf)<Date.parse(item.dataAsOf))&&
      !(file.startsWith('mm-')&&!remote?.files?.[file]&&
        Date.parse(remote?.files?.['mm-venues-0.json']?.dataAsOf)>=Date.parse(item.dataAsOf)))selected[file]=item
  }
  const files=new Map()
  let until=now+300000,budget=32000000,records=170000
  for(const file of [...new Set([transit,...core,...Object.keys(selected)])]){
    const item=selected[file]
    if(!types.test(file)||!item||!Number.isSafeInteger(item.bytes)||item.bytes<1||item.bytes>budget||
       item.count>records||files.size>=24||expiry(file,item)<=now)continue
    files.set(file,item)
    budget-=item.bytes
    records-=item.count
    until=Math.min(until,expiry(file,item))
  }
  for(const file of loaded.keys())if(!files.has(file))loaded.delete(file)
  const incomplete=core.some(f=>!files.has(f))||
    Object.keys(remote?.files||build.catalog?.files||{}).some(f=>f!==transit&&types.test(f)&&!files.has(f))
  return {files,local,dir:build.dir,until,incomplete,pending:new Map()}
}

function catalog(){
  if(active&&active.until>Date.now())return active
  checking??=refresh().then(c=>active=c).finally(()=>{checking=null})
  return checking
}

function validate(buffer,file,item){
  if(buffer?.length!==item.bytes||expiry(file,item)<=Date.now())return null
  const data=JSON.parse(buffer)
  if(data?.dataAsOf!==item.dataAsOf||!/^OpenStreetMap\b/.test(data.source))return null
  const rows=file===transit?data.routes:data.places
  if(!Array.isArray(rows)||rows.length!==item.count)return null
  if(file!==transit&&!rows.every(p=>typeof p?.id==='string'&&placeId.test(p.id)&&
    typeof p.name==='string'&&p.name.trim()&&p.name.length<=512&&typeof p.category==='string'&&
    Number.isFinite(p.lat)&&p.lat>=9&&p.lat<=29&&Number.isFinite(p.lon)&&p.lon>=92&&p.lon<=102&&
    (p.nameLocal==null||typeof p.nameLocal==='string'&&p.nameLocal.length<=512)&&
    (p.typeLabel==null||typeof p.typeLabel==='string')&&
    (p.aliases==null||Array.isArray(p.aliases)&&p.aliases.length<=48&&
      p.aliases.every(a=>typeof a==='string'&&a.length<=512))))return null
  return {data,via:item.via,dataAsOf:item.dataAsOf}
}

async function load(c,file,signal){
  const item=c.files.get(file)
  if(!item)return null
  const prior=loaded.get(file)
  if(prior&&['dataAsOf','bytes','count'].every(k=>prior.item[k]===item[k]))return prior.value
  if(item.via==='daily'){
    try{
      const value=validate(await download(file,signal,item.bytes),file,item)
      if(value){loaded.set(file,{item,value});return value}
    }catch{ /* Try the current bundled copy. */ }
    c.until=Math.min(c.until,Date.now()+60000)
    if(prior&&expiry(file,prior.item)>Date.now()&&
      !(Date.parse(c.local[file]?.dataAsOf)>Date.parse(prior.item.dataAsOf)))return prior.value
  }
  const fallback=c.local[file]
  if(!fallback||!c.dir)return null
  try{
    const buffer=await readFile(join(process.cwd(),c.dir,file))
    const value=validate(buffer,file,fallback)
    if(value)loaded.set(file,{item:fallback,value})
    return value
  }catch{return null}
}

function getFile(c,file,signal){
  if(!c.pending.has(file))c.pending.set(file,load(c,file,signal).then(value=>{
    if(value)c.until=Math.min(c.until,expiry(file,value))
    return value
  }))
  return c.pending.get(file)
}

export async function readCatalogFile(file){
  if(typeof file!=='string'||!types.test(file))return null
  return getFile(await catalog(),file,AbortSignal.timeout(5500))
}

async function prepare(c){
  const files=[...c.files.keys()].filter(f=>f!==transit)
  const signal=AbortSignal.timeout(5500),queue=files.values()
  const results=new Map()
  await Promise.all(Array.from({length:4},async()=>{
    for(const file of queue)results.set(file,await getFile(c,file,signal))
  }))
  const sources=files.map(f=>results.get(f)).filter(Boolean)
    .sort((a,b)=>Date.parse(a.dataAsOf)-Date.parse(b.dataAsOf))
  const rows=combineExtracts(...sources.map(s=>s.data)).filter(p=>text(p.name))
  const via=new Set(sources.map(s=>s.via))
  const meta={source:'OpenStreetMap contributors',dataAsOf:sources[0]?.dataAsOf??null,
    latestDataAsOf:sources.at(-1)?.dataAsOf??null,via:via.size>1?'mixed':sources[0]?.via??'none',
    partial:c.incomplete||files.some(f=>results.get(f)?.dataAsOf!==c.files.get(f).dataAsOf||
      results.get(f)?.data.places.length!==c.files.get(f).count)}
  return {meta,rows,byId:new Map(rows.map(p=>[p.id,p]))}
}

async function index(){
  const c=await catalog()
  c.db??=prepare(c)
  return c.db
}

function publicPlace(p,origin){
  const category=p.category==='place'?categoryForQuery(p.typeLabel)||p.category:p.category
  const out={id:p.id,name:text(p.name),lat:p.lat,lon:p.lon,category,dataAsOf:p.dataAsOf}
  for(const key of ['nameLocal','typeLabel','area','address','hours','phone','website','ref','network','operator']){
    const value=text(p[key])
    if(value&&(key!=='website'||/^https?:\/\/[^/\s]+/i.test(value)))out[key]=value
  }
  if(origin)out.distanceMetres=Math.round(distance(origin,p))
  return out
}

function response(db,places=[],status=places.length?'ok':'not_found'){
  return {...db.meta,places,status:db.rows.length?status:'unavailable'}
}

export async function placeDetails({id}={}){
  const db=await index()
  const p=typeof id==='string'&&placeId.test(id)&&db.byId.get(id)
  return response(db,p?[publicPlace(p)]:[])
}

// Resolve only named public places. A generic town or landmark name may
// identify several pins. Never pick a user's location or a city by default.
const town=p=>p.typeLabel==='City'||p.typeLabel==='Town'
const landmarkKey=key=>['sule','ဆူးလေ'].includes(key)?'sulepagoda':key
function anchors(db){
  if(db.anchors)return db.anchors
  const map=new Map()
  for(const p of db.rows){
    for(const name of new Set([p.name,p.nameLocal,...(p.aliases||[])].filter(Boolean).map(normalName))){
      if(!name)continue
      if(!map.has(name))map.set(name,[])
      map.get(name).push(p)
    }
  }
  db.anchors=map
  return map
}

function locate(db,input){
  const area=input.replace(/^(?:in|at|near|around)\s+/i,'')
    .replace(/(?:အနီးအနား|အနီး|အနား|နား)(?:မှာ|က)?$/u,'').trim()
  const district=resolveDistrict(area)
  if(district)return {point:district,kind:'district'}
  const key=normalName(area).replace(/(?:မြို့|city)$/u,'')
  const matches=(anchors(db).get(landmarkKey(key))||[]).filter(p=>p.category!=='bus_stop'&&p.typeLabel!=='Street')
  const towns=matches.filter(town)
  const pool=towns.length?towns:matches
  if(pool.length>1)return {choices:pool.slice(0,5).map(({id,name,lat,lon})=>({id,name,lat,lon}))}
  if(pool.length)return {point:pool[0],kind:towns.length?'town':'landmark'}
  return null
}

export async function searchPlaces({query,category,area,limit}={}){
  const db=await index()
  if(!db.rows.length)return response(db)
  const q=text(query),requested=text(area),selected=categoryForQuery(text(category))
  const count=Number.isInteger(limit)?Math.max(1,Math.min(limit,10)):5
  if((!q&&!selected)||text(category)&&!selected)return response(db)
  const kind=categoryForQuery(q)
  if(kind&&selected&&kind!==selected)return response(db)
  const parsed=parseAreaQuery(q,selected)
  const target=requested||parsed?.area
  const near=/(?:\b(?:in|at|near|around)\s+|အနီး|အနား)/iu.test(q)
  let found=target&&locate(db,target)
  // A hotel's own name may look like a request for hotels near that hotel.
  // Prefer the full title for ordinary name searches.
  const key=normalName(q)
  const exact=[]
  if(!requested&&!kind&&key&&!near&&found?.kind!=='district'&&found?.kind!=='town'){
    const names=anchors(db)
    for(const k of new Set([landmarkKey(key),key])){
      for(const p of names.get(k)||[])if(matchesCategory(p,selected))exact.push(p)
    }
    if(exact.length)found=null
  }
  if(found?.choices)return {...response(db,[],'ambiguous_area'),choices:found.choices}
  if(!found&&(requested||near&&parsed))return response(db,[],'unknown_area')
  const point=found?.point
  if(requested&&parsed?.district&&parsed.district!==point)return response(db)
  const areaOnly=point&&parsed&&(!requested||normalName(parsed.area)===normalName(requested))
  const filter=selected||kind||(areaOnly?parsed.category:'')
  const term=areaOnly||kind||!q?'':q
  let rows
  if(!point&&term&&(exact.length||key.length<=1)){
    rows=exact.sort((a,b)=>Number(town(b))-Number(town(a)))
  }else if(!term&&point){
    const input=found.kind==='district'?filter+' '+point.name:filter
    rows=searchRecords(db.rows,input,point,filter)
  }else{
    const pool=point&&found.kind==='district'?db.rows.filter(p=>inDistrict(p,point)):db.rows
    if(!term)rows=pool.filter(p=>matchesCategory(p,filter)).sort((a,b)=>a.name.localeCompare(b.name))
    else{
      // Without an area, rank by title and never report distance from an
      // arbitrary place as "nearby".
      rows=searchRecords(pool,term,point||pool[0],filter)
      if(!point){
        const titles=new Map(rows.map(p=>[p,normalName(p.name).startsWith(key)]))
        rows.sort((a,b)=>Number(titles.get(b))-Number(titles.get(a))||a.name.localeCompare(b.name))
      }
    }
  }
  const result=response(db,rows.slice(0,count).map(p=>publicPlace(p,point)))
  if(point)result.origin={name:point.name,lat:point.lat,lon:point.lon,kind:found.kind}
  return result
}
