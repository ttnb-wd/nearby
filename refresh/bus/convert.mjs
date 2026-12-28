import {readFileSync,statSync,writeFileSync} from 'node:fs'
const file = 'refresh/bus/stops.json'
const input = JSON.parse(readFileSync(file))
if (input.remark) throw Error(input.remark)
const bounds = {south:16.744,west:96.055,north:16.965,east:96.255}
const places = []
// Omit unclear dual-use POI tags, co-located duplicate nodes and old waypoint duplicates.
const exclude = new Set([4390145689,5227054421,5901194993,5444312345,10928106405,10664999922])
const within = ({lat,lon}) => lat>=bounds.south && lat<=bounds.north && lon>=bounds.west && lon<=bounds.east
const meters = (a,b) => Math.hypot((a.lat-b.lat)*111200,(a.lon-b.lon)*106300)
for (const entry of input.elements) {
  const {type,id,tags:t} = entry
  const pos = entry.center || entry
  if (!within(pos) || exclude.has(id)) continue
  if (t.public_transport==='stop_position' || t.bus==='no' || ['disused','abandoned','proposed','construction','inactive'].some(k=>t[k]==='yes')) continue
  if (type==='way' && places.some(p=>meters(p,pos)<6)) continue
  const name = (t['name:en'] || t.name || t['name:my'] || 'Bus stop').trim().replace(/\s+\(?\d+\s*(?:kyat|ks)\)?$/i,'')
  const local = (t['name:my'] || t.name || '').trim()
  const place = { id:type+'/'+id, name, lat:pos.lat, lon:pos.lon, category:'bus_stop' }
  if (local && name!==local) place.nameLocal = local
  for (const k of ['ref','network','operator']) if (t[k]?.trim()) place[k]=t[k].trim()
  places.push(place)
}
const center = {lat:16.77441,lon:96.15877}
places.sort((a,b)=>meters(center,a)-meters(center,b))
const payload = {
  retrievedAt:statSync(file).mtime.toISOString(),
  dataAsOf:input.osm3s.timestamp_osm_base,
  source:'OpenStreetMap via Overpass API',
  attribution:'© OpenStreetMap contributors',
  attributionUrl:'https://www.openstreetmap.org/copyright',
  license:'ODbL 1.0',
  licenseUrl:'https://opendatacommons.org/licenses/odbl/1-0/',
  coverage:'Mapped bus stops and bus platforms in part of Yangon. Service details are unverified.',
  bounds,
  places
}
for (const key of ['id','latlon']) {
  const uniques = new Set(places.map(p=>key==='id' ? p.id : p.lat+','+p.lon))
  if (uniques.size!==places.length) throw Error('duplicate '+key)
}
const raw = new Map(input.elements.map(e=>[e.type+'/'+e.id,e]))
for (const p of places) {
  const src = raw.get(p.id)
  const pos = src.center || src
  if (!p.name || pos.lat!==p.lat || pos.lon!==p.lon || !within(p)) throw Error('coordinates')
  if (!['ref','network','operator'].every(k=>p[k]===src.tags[k]?.trim())) throw Error('bad source')
}
writeFileSync('public/data/bus-stops.json',JSON.stringify(payload)+'\n')
console.log(places.length,places.filter(p=>p.name==='Bus stop').length,places.filter(p=>p.nameLocal).length,places.filter(p=>p.ref).length,places.slice(0,4))


