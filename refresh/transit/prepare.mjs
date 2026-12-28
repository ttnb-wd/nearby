import {readFileSync,writeFileSync,statSync} from 'node:fs'
const input='refresh/transit/osm-routes.json'
const osm=JSON.parse(readFileSync(input))
const ways=new Map(JSON.parse(readFileSync('refresh/transit/osm-ways.json')).elements.map(w=>[w.id,w]))
const ages=new Map(readFileSync('refresh/transit/ages.tsv','utf8').split(/\r?\n/).map(l=>l.split('\t')).map(([id,h])=>[+id,h?.slice(0,10)]))
const relations=osm.elements.filter(e=>e.type==='relation')
const stopsRaw = new Map(osm.elements.filter(e=>e.type==='node').map(n=>[n.id,n]))
const local=new Map(JSON.parse(readFileSync('public/data/bus-stops.json')).places.map(n=>[n.id,n]))
const dist=(p,q)=>Math.hypot((p.lat-q.lat)*111193,(p.lon-q.lon)*106250)
function match(p,lines){
 let best=Infinity,position=-1
 for(const [i,w] of lines.entries()){
   const b=w.bounds
   if(!b || p.lat>b.maxlat+.001 || p.lat<b.minlat-.001 || p.lon>b.maxlon+.001 || p.lon<b.minlon-.001)continue
   for(let k=1;k<w.geometry.length;k++){
     const a=w.geometry[k-1],z=w.geometry[k]
     const dx=(z.lon-a.lon)*106250,dy=(z.lat-a.lat)*111193
     const x=(p.lon-a.lon)*106250,y=(p.lat-a.lat)*111193
     const t=Math.min(1,Math.max(0,(dx*x+dy*y)/(dx*dx+dy*dy)))
     const d=Math.hypot(x-t*dx,y-t*dy)
     if(d<best){best=d;position=i}
   }
 }
 return {d:best,position}
}
function stop(p){
 const t=p?.tags
 if(!t || t.highway!=='bus_stop' || t.public_transport==='stop_position' || t.disused==='yes' || t.bus==='no')return
 const id='node/'+p.id
 const original=local.get(id)
 if (!original && p.lat>=16.744 && p.lat<=16.965 && p.lon>=96.055 && p.lon<=96.255)return
 const en=(original?.name || t['name:en'] || t.name || t['name:my'])?.trim()
 const mm=(original?.nameLocal || t['name:my'] || t.name)?.trim()
 if(!en||en==='Bus stop')return
 const names={name:en}
 if(mm&&en!==mm)names.nameLocal=mm
 return {id,lat:p.lat,lon:p.lon,category:'bus_stop',...names}
}
const records=[]
for(const relation of relations){
 const {tags:g,members,id}=relation
 if(g.operator!=='YBS'||!g.to||!g.ref||!g.ref.match(/^\(?(\d+)\b/))continue
 const lines=members.filter(m=>m.type==='way').map(m=>ways.get(m.ref)).filter(Boolean)
 const entries=members.filter(m=>m.type==='node'&&/^(platform|stop|stop:\d+)$/.test(m.role))
 const ref=g.ref.match(/^\(?(\d+)\b/)[1]
 const candidates=[]
 for(const m of entries){
   const p=stop(stopsRaw.get(m.ref))
   if(!p)continue
   const linesInLabel=p.name.match(/(?:#|YBS[- ]+)([0-9,\/]+)/i)
   if(linesInLabel && !linesInLabel[1].split(/[,\/]/).includes(ref))continue
   const anchor=match(p,lines)
   const n=+m.role.split(':')[1]
   candidates.push({p,...anchor,n})
 }
 if(candidates.length<3 || !lines.length)continue
 let jumps=0,backwards=0,skipped=0
 const fragments=[]
 let seq=[]
 for(const c of candidates){
   if(c.d>65){skipped++; continue}
   const last=seq.at(-1)
   if(last?.p.id===c.p.id)continue
   if(last && (dist(c.p,last.p)>2400||last.position>c.position+2||last.n>=c.n)){
     if(dist(c.p,last.p)>2400)jumps++
     if(last.position>c.position+2)backwards++
     fragments.push(seq)
     seq=[]
   }
   seq.push(c)
 }
 fragments.push(seq)
 const clean=fragments.filter(f=>f.length>=3)
 const count=clean.reduce((n,f)=>n+f.length,0)
 console.log(id,ref,g.to,entries.length,'->',count,'road gaps',skipped,'jumps',jumps,'backward',backwards,'fragments',clean.map(f=>f.length).join('/'))
 if(ref==='61')console.log('61 details',candidates.map(c=>c.position+':'+Math.round(c.d)).join(' '))
 for(const f of clean) records.push({ref,headsign:g.to.trim(),relationId:id,...(ref!==g.ref?{variant:g.ref}:{}),edited:ages.get(id),stops:f.map(c=>c.p)})
}
console.log('total',records.length,new Set(records.map(r=>r.ref)).size,new Set(records.map(r=>r.relationId)).size,records.reduce((n,r)=>n+r.stops.length,0),new Set(records.flatMap(r=>r.stops.map(p=>p.id))).size)
writeFileSync('refresh/transit/trial.json',JSON.stringify(records))

const stopTable=[],ids=new Map()
const routes=records.map(r=>({...r,stops:r.stops.map(p=>{
 if(!ids.has(p.id)){ids.set(p.id,stopTable.length);stopTable.push(p)}
 return ids.get(p.id)
})}))
const output={
 source:'OpenStreetMap via Overpass API',
 attribution:'© OpenStreetMap contributors',
 attributionUrl:'https://www.openstreetmap.org/copyright',
 license:'ODbL 1.0',
 licenseUrl:'https://opendatacommons.org/licenses/odbl/1-0/',
 retrievedAt:statSync(input).mtime.toISOString(),
 dataAsOf:osm.osm3s.timestamp_osm_base,
 coverage:'Partial Yangon bus network. Ordered OSM stop sequences may omit intermediate stops. No timetable, service or operating direction is guaranteed.',
 query:readFileSync('refresh/transit/routes.overpass','utf8').trim(),
 validation:'Retained directed sequences of at least three named stops with explicit stop or platform roles on mapped YBS bus relations. Excluded disused, conflicting or unidentified stops, and stops farther than 65 m from the relation road network. Split sequences at large (>2.4 km) gaps and conflicting member order.',
 stops:stopTable,routes
}
writeFileSync('public/data/yangon-transit.json',JSON.stringify(output)+'\n')


