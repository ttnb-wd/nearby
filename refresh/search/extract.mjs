import {readFileSync as read, writeFileSync,statSync} from 'node:fs'
import assert from 'node:assert/strict'
const dir='refresh/search/', src=dir+'source.json'
const raw=JSON.parse(read(src)),query=read(dir+'query.overpass','utf8').trim()
assert(!raw.remark && raw.elements.length && raw.osm3s.timestamp_osm_base)
const sourceIndex=new Map(raw.elements.map(e=>[e.type+'/'+e.id,e]))
const {bounds,places:bus}=JSON.parse(read('public/data/bus-stops.json'))
const known=[]
const reserved=new Set([...bus,...known].map(x=>x.id))
const allowed={}
for(const row of query.split('\n')) {
  const m=row.match(/nw\["(\w+)"~"\^\(([^)]+)\)/)
  if(m)allowed[m[1]]=new Set(m[2].split('|'))
}
const titles={outdoor:'Outdoor equipment shop',motorcycle:'Motorcycle shop',shoes:'Shoe shop',jewelry:'Jewelry shop',stationery:'Stationery shop',furniture:'Furniture shop',cosmetics:'Cosmetics shop',cafe:'Cafe',ice_cream:'Ice cream shop',dentist:'Dental clinic',atm:'ATM',bureau_de_change:'Currency exchange',marketplace:'Market',place_of_worship:'Place of worship',fuel:'Fuel station',taxi:'Taxi stand',townhall:'Town hall',mall:'Shopping mall',convenience:'Convenience store',books:'Bookshop',general:'General store',mobile_phone:'Mobile phone shop',computer:'Computer shop',clothes:'Clothing shop',beauty:'Beauty salon',pet:'Pet shop',toys:'Toy shop',travel_agency:'Travel agency',sports:'Sports shop',gift:'Gift shop',coffee:'Coffee shop',tea:'Tea shop',hardware:'Hardware store',bicycle:'Bicycle shop',electronics:'Electronics shop',guest_house:'Guest house',information:'Visitor information',station:'Railway station',halt:'Railway halt',aerodrome:'Airport',terminal:'Airport terminal',building:'Historic building',suburb:'Suburb',quarter:'Quarter',neighbourhood:'Neighbourhood'}
const rejectedText=/\b(closed|private|abandoned|permanently|disused|military|army|defense|defence|police|navy|barracks|cantonment|garrison|tatmadaw|naval|destroyed|cancelled|not open|proposed|not here|not exist|not there|no longer|moved|out of business|construction|vacant|ruin|removed|demolished|moved to|ceased|air force|restricted|checkpoint|prison|airbase|armed forces|airbase|coming soon|demolished|shut down)\b|တပ်မတော်|တပ်ရင်း|စစ်တပ်|စစ်ဘက်|စစ်တက္ကသိုလ်|စစ်ဆေးရုံ|တပ်စခန်း|ရဲစခန်း|တပ်နယ်|ကာကွယ်ရေးဝန်ကြီးဌာန|တပ်ဆေး|တပ်ဦး|ပိတ်သိမ်း|ယာယီပိတ်|ပိတ်ထား|စစ်ဗျူဟာ/iu
const contact=/^09\s|\+95|[<>@]|(?:https?:\/\/|www\.|wa\.me|facebook\.com|t\.me\/)|(?:\p{N}[.\s()\-/]*){7,}|(?:\bdr\.?\s|ဒေါက်တာ)/iu
const generic=/^(?:pharmacy|restaurant|cafe|café|bar|bus station|school|hotel|bank|bank atm|mall|shop|place of worship|market|atm|supermarket|store|tea shop|ကျောင်း|ဆေးဆိုင်|ဆိုင်|စားသောက်ဆိုင်|ဘုရား|guest house|guesthouse|clinic|house|hospital|hostel|bus stop|shopping mall|coffee shop|convenience store|shoe shop|bakery|pub|pagoda|mosque|church|department store)$/i
const unknown=/^(?:none|no|yes|unknown|test|noname|unnamed|n\/?a|null|not known|no name|home|my home|my house|our home|our house|house|အိမ်|နေအိမ်|အိမ်လိပ်စာ|အိမ်နေရာ|ကိုယ်ပိုင်အိမ်|name|မသိ|မရှိ|အမည်မသိ|to be confirmed|tbc|tbd|fixme|unnamed road)$/i
function clean(value) {
  const x=value?.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim()
  if(!x||x.length>180||unknown.test(x)||contact.test(x)||rejectedText.test(x)||!/[\p{L}\p{N}]/u.test(x))return
  return x
}
const exclude=new Set(['node/4317760891','node/5443306004','node/5443306003','node/6337601191']) // Direction label, conflicting exact-location tea shops and an unconfirmed guesthouse
const normalize=s=>(s||'').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu,'')
const metros=(p,q)=>Math.hypot((p.lat-q.lat)*111200,(p.lon-q.lon)*106350)
const within=({lat,lon})=>lat>=bounds.south&&lat<=bounds.north&&lon>=bounds.west&&lon<=bounds.east
function classify(t){
  if(t.tourism==='hotel')return {category:'hotel'}
  if(t.amenity==='restaurant')return {category:'restaurant'}
  if(['bar','pub'].includes(t.amenity))return {category:'bar'}
  let kind
  for(const key of ['aeroway','railway','amenity','healthcare','shop','leisure','building','tourism','historic','place']) {
    if(allowed[key].has(t[key])) {kind=t[key]; break}
  }
  if(kind==='place_of_worship'&&allowed.building.has(t.building))kind=t.building
  if(kind==='place_of_worship' && /\b(Pagoda|Paya)\b/i.test(t['name:en']||t.name))kind='pagoda'
  if(!kind&&t.natural==='water'&&t.water==='lake')kind='lake'
  if(!kind && t.shop && /^[a-z_]{2,40}$/.test(t.shop))kind=t.shop==='yes'?'shop':t.shop
  if(!kind)return
  const typeLabel=titles[kind]||kind.replaceAll('_',' ').replace(/^./,c=>c.toUpperCase())
  return {category:'place',typeLabel,...(t.shop?{shop:t.shop.slice(0,42)}:{})}
}
function alias(place, names){
  const seen=new Set([place.name,place.nameLocal,...place.aliases||[]].map(normalize))
  for(const n of names){
    const s=clean(n), key=normalize(s)
    if(!key||seen.has(key))continue
    seen.add(key)
    ;(place.aliases ||= []).push(s)
  }
}
const records=[]
for (const [id,e] of sourceIndex) {
  const t=e.tags,pos=e.center||e
  if(!within(pos)||reserved.has(id)||exclude.has(id))continue
  if(t.military||t.landuse==='military'||t.aerodrome==='military'||t['aerodrome:type']==='military'||['ruins','house','apartments','military'].includes(t.building))continue
  if(t.access&&!['customers','yes','public','permissive'].includes(t.access))continue
  if(['closed','abandoned','disused','removed','demolished','construction','proposed','inactive','destroyed'].some(k=>t[k]&&t[k]!=='no'))continue
  if(t.end_date||/^(off|closed|no)$/i.test(t.opening_hours||''))continue
  if(Object.keys(t).some(k=>/^(name|alt_name|loc_name|official_name|note|description|fixme|status|operator|brand|opening_hours|landuse|building|owner|access|aerodrome|aeroway|operator:type)(:|$)/.test(k)&&rejectedText.test(t[k])))continue
  const name=clean(t['name:en'])||clean(t.name)||clean(t['name:my'])
  if(!name||generic.test(name)||!/[\p{L}]/u.test(name))continue
  const type=classify(t)
  if(!type)continue
  const p={id,...type,name,lat:pos.lat,lon:pos.lon}
  if(clean(t.opening_hours))p.hours=clean(t.opening_hours)
  if(clean(t.cuisine))p.cuisine=clean(t.cuisine)
  const area=clean(t['addr:suburb'])||clean(t['addr:city'])
  if(area)p.area=area
  const local=[t['name:my'],t['name:mm'],t.name].map(clean).find(v=>v&&v!==name&&/\p{Script=Myanmar}/u.test(v))
  if(local)p.nameLocal=local
  const variants=[t.name,t['name:en'],t['name:my'],t['name:mm'],t['name:ဗမာ'],t.short_name,t['short_name:en'],t.loc_name,t.official_name,t['official_name:en'],t.alt_name,t['alt_name:en'],t['alt_name:my'],t.iata,t.icao].filter(Boolean).flatMap(s=>s.split(';'))
  alias(p,variants)
  const street=clean(t['addr:street:en'])||clean(t['addr:street'])||clean(t['addr:street:my'])
  if(street && !/^(?:street|road|yangon|unnamed)$/i.test(street)){
    const number=clean(t['addr:housenumber'])
    const address=clean([number,street].filter(Boolean).join(' '))
    if(address)p.address=address

  }
  records.push(p)
}
const center={lat:16.77441,lon:96.15877}
records.sort((a,b)=>metros(a,center)-metros(b,center))
const signature=p=>p.category+'|'+normalize(p.name.replace(/^the\s+/i,''))
const byName=new Map(),places=[]
function add(p){
  const key=signature(p)
  if(!byName.has(key))byName.set(key,[])
  byName.get(key).push(p)
}
known.forEach(add)
const order={'way/117388457':-2,'way/131745510':-2,'way/480039800':-2,'way/117379705':-1,'way/477836654':-1,'node/12766106171':-1}
records.sort((a,b)=>(order[a.id]||0)-(order[b.id]||0))
const twins={'way/117379705':'way/117388457','way/477836654':'way/131745510','node/12766106171':'way/480039800'}
for(const p of records){
  const duplicate=twins[p.id]?places.find(q=>q.id===twins[p.id]):byName.get(signature(p))?.find(q=>p.typeLabel===q.typeLabel && metros(p,q)<=(reserved.has(q.id)||p.id.split('/')[0]!==q.id.split('/')[0]?25:10))
  if(duplicate){
    if(!reserved.has(duplicate.id))alias(duplicate,[p.name,p.nameLocal,...p.aliases||[]])
    continue
  }
  add(p)
  places.push(p)
}
places.sort((a,b)=>metros(a,center)-metros(b,center))
const result={
  source:'OpenStreetMap via Overpass API',endpoint:'https://overpass-api.de/api/interpreter',
  dataAsOf:raw.osm3s.timestamp_osm_base,retrievedAt:statSync(src).mtime.toISOString(),
  attribution:'© OpenStreetMap contributors',attributionUrl:'https://www.openstreetmap.org/copyright',
  license:'ODbL 1.0',licenseUrl:'https://opendatacommons.org/licenses/odbl/1-0/',
  coverage:'Selected named points of interest and neighbourhoods within part of Greater Yangon. This supplement omits existing Yangon and bus-stop IDs. Areas use bounding-box centers, which may differ from entrances. Listings and operating status are unverified.',
  bounds,query,places
}
const ids=new Set()
for(const p of places) {
  const e=sourceIndex.get(p.id),pos=e.center||e
  assert(within(p)&&p.lat===pos.lat&&p.lon===pos.lon)
  assert(!ids.has(p.id)&&!reserved.has(p.id))
  ids.add(p.id)
  assert(p.name&&[e.tags.name,e.tags['name:en'],e.tags['name:my']].map(clean).includes(p.name))
  assert((p.category==='place')===Boolean(p.typeLabel))
  assert([p.name,p.nameLocal,p.address,...p.aliases||[]].filter(Boolean).every(v=>!contact.test(v)&&!rejectedText.test(v)))
}
const downtown=places.filter(p=>p.category!=='place'&&metros(p,center)<2400)
const primary=new Set(downtown.map(p=>p.id))
writeFileSync('public/data/yangon.json',JSON.stringify({...result,coverage:'Mapped venues in central Yangon',places:downtown})+'\n')
const json=JSON.stringify({...result,places:places.filter(p=>!primary.has(p.id))})
assert(Buffer.byteLength(json)<4e6)
writeFileSync('public/data/yangon-search.json',json+'\n')
console.log({raw:raw.elements.length,records:records.length,places:places.length,size:Buffer.byteLength(json)+1,local:places.filter(p=>p.nameLocal).length,aliases:places.filter(p=>p.aliases?.length).length,address:places.filter(p=>p.address).length})
console.log(Object.fromEntries(['hotel','restaurant','bar','place'].map(k=>[k,places.filter(p=>p.category===k).length])))
console.log(new Set(places.map(p=>p.typeLabel)))
console.log(places.filter(p=>/^(Shwedagon Pagoda|Sule Pagoda|Yangon International Airport|Yangon Central Railway|Junction City|Bogyoke Aung San Market|Myanmar Plaza)$/.test(p.name)))




