export const SULE = {lat:16.77441,lon:96.15877}
export const INITIAL = {lat:16.77165,lon:96.15915,zoom:14.12}
export const point = ({lon,lat}) => [lon,lat]
const radians = deg => deg * Math.PI / 180

export function distance(a,b) {
  const dx = Math.sin(radians(b.lon - a.lon)/2)
  const dy = Math.sin(radians(b.lat - a.lat)/2)
  const h = dy*dy + Math.cos(radians(a.lat))*Math.cos(radians(b.lat))*dx*dx
  return 12742000 * Math.asin(Math.sqrt(Math.min(1,h)))
}

export function formatDistance(meters) {
  if (meters < 10) return '<10 m'
  if (meters < 995) return Math.round(meters/10)*10 + ' m'
  return (meters/1000).toFixed(meters < 10000 ? 1 : 0) + ' km'
}

const text = value => value.trim().normalize('NFC').toLowerCase()

export function resultsFor({places,category,query,radius=Infinity,origin}) {
  const terms = text(query).split(/\s+/)
  const list = []
  for (const place of places) {
    if (category && place.category !== category) continue
    if (place.category==='hotel' && /^(?:phone kyi kyaung|ဘုန်းကြီးကျောင်း)$/iu.test(place.name.trim()))continue
    const d = distance(origin,place)
    if (d > radius) continue
    if(query){
      const searchable = text([place.name,place.nameLocal,place.cuisine,place.address,place.category==='bus_stop'?'bus stop bus stops ကားမှတ်တိုင်':place.category,place.ref,place.network,place.operator].join(' '))
      if (!terms.every(t => searchable.includes(t))) continue
    }
    list.push({...place,d})
  }
  return list.sort((a,b) => a.d-b.d)
}

// Read the currently loaded map, including inside the Yangon extract.
export function fromTiles(features, center, maxDistance=Infinity) {
  const byId = new Map()
  for (const item of features) {
    const p = item.properties
    const kind = p.subclass || p.class
    const category = kind === 'pub' ? 'bar' : ['hotel','restaurant','bar','bus_stop'].includes(kind) ? kind : 'place'
    const name = p['name:en'] || p.name_en || p.name || (category==='bus_stop'?'Bus stop':'')
    if (!name || item.geometry.type !== 'Point') continue
    const [lon,lat] = item.geometry.coordinates
    const pos = {lon,lat}
    if (!Number.isFinite(lon)||!Number.isFinite(lat)||Math.abs(lon)>180||Math.abs(lat)>85.051129)continue
    if (Number.isFinite(maxDistance)&&distance(pos,center)>maxDistance) continue
    const id = 'map/' + [category==='place'?'place/'+kind:category,name,lon.toFixed(5),lat.toFixed(5)].join('/')
    const typeLabel=category==='place'?placeType(kind):undefined
    byId.set(id,{id,category,name,lon,lat,typeLabel,nameLocal:p.name !== name ? p.name : undefined,
      ...(p.class==='shop'?{shop:kind}:{})})
  }
  return [...byId.values()]
}

export function placeType(kind) {
  const label=String(kind||'place').replaceAll('_',' ')
  return label[0].toUpperCase()+label.slice(1)
}

export const normalName=s=>text(s||'').replace(/^the\s+/,'').replace(/[^\p{L}\p{M}\p{N}]/gu,'')

// A map's generic "place" bucket includes independent facilities, e.g. an
// ATM and a bank with the same name. Never infer the type from the name.
const knownKinds=new Map()
export function venueKind(p){
  if(p.category!=='place')return p.category
  const label=p.typeLabel||p.kind||'place'
  if(knownKinds.has(label))return knownKinds.get(label)
  const type=normalName(String(label))
  const kind=type==='fastfood'||type==='fastfoodrestaurant'?'restaurant':type.replace(/store$/,'shop')
  if(knownKinds.size<1024)knownKinds.set(label,kind)
  return kind
}

const datedSources=new WeakMap()
export function combineExtracts(...sources){
  const rows=new Map()
  for(const source of sources){
    if(!source?.places)continue
    if(!datedSources.has(source))datedSources.set(source,source.places.map(p=>({...p,dataAsOf:source.dataAsOf})))
    for(const place of datedSources.get(source))rows.set(place.id,place)
  }
  return [...rows.values()]
}

// Distinguish pairs of nearby boarding points by their relative location.
// This describes the map pin only, never an unverified travel direction.
export function stopSides(rows){
  const groups=new Map(),labels=new Map()
  for(const p of rows){
    if(p.category!=='bus_stop')continue
    const name=normalName(p.nameLocal||p.name)
    if(!groups.has(name))groups.set(name,[])
    groups.get(name).push(p)
  }
  for(const group of groups.values()){
    if(group.length!==2)continue
    const [a,b]=group
    const meters=distance(a,b)
    if(meters<5||meters>200)continue
    const dx=(a.lon-b.lon)*Math.cos(radians(a.lat)),dy=a.lat-b.lat
    const horizontal=Math.abs(dx)>Math.abs(dy)
    const first=horizontal?dx>0:dy>0
    const pair=horizontal?['East pin','West pin']:['North pin','South pin']
    labels.set(a.id,pair[first?0:1])
    labels.set(b.id,pair[first?1:0])
  }
  return labels
}

// Attach dated details to current map features. Nearby opposite-side boarding
// points can have the same name, so these are matched by position, not name.
const key=(type,x,y)=>type+'/'+x+'/'+y
const cell=n=>Math.floor(n*1000)
const indexes=new WeakMap()
function nearbyIndex(local) {
  if(indexes.has(local))return indexes.get(local)
  const index=new Map()
  for (const p of local) {
    const k=key(venueKind(p),cell(p.lon),cell(p.lat))
    if(!index.has(k))index.set(k,[])
    index.get(k).push(p)
  }
  indexes.set(local,index)
  return index
}
export function mergePlaces(tiles,local) {
  if(!local.length)return tiles
  if(!tiles.length)return local
  const index=nearbyIndex(local)
  const seen=new Set()
  const merged=tiles.map(p=>{
    let match,limit=p.category==='bus_stop'?5:50,duplicate=false
    const x=cell(p.lon),y=cell(p.lat),kind=venueKind(p)
    for(let i=x-1;i<=x+1;i++)for(let j=y-1;j<=y+1;j++){
      for(const item of index.get(key(kind,i,j))||[]){
        const gap=distance(p,item)
        if(gap>=limit)continue
        const sameName=normalName(item.name)===normalName(p.name)||
          (item.nameLocal && normalName(item.nameLocal)===normalName(p.nameLocal||p.name))
        if(seen.has(item.id)){
          if(sameName && p.category!=='bus_stop' && gap<25 && item.id.startsWith('way/'))duplicate=true
          continue
        }
        if(p.category==='bus_stop'||sameName){
          match=item
          limit=gap
        }
      }
    }
    if(!match)return duplicate ? null : p
    seen.add(match.id)
    // A reviewed boarding point has more precise coordinates and may have
    // historic fare information removed from the raw map label.
    return match
  })
  return merged.filter(Boolean).concat(local.filter(p=>!seen.has(p.id)))
}

// Reserve space for the landmark, current position and controls, then select a
// spread of markers. All matches remain available in the scrollable list.
export function coversControl(rects,x,y,width,height) {
  return rects.some(r=>x+width/2>r.left&&x-width/2<r.right&&y+height/2>r.top&&y-height/2<r.bottom)
}

// The selected pin is enlarged by 1.28. Use actual available label space,
// including the GPS badge, and keep the full title in the detail sheet.
export function labelSpace(frame,rects,point,mobile){
  const {x,y}=point
  const max=Math.min(282,frame.width*.79)
  const slots=[]
  for(const below of [false,true]){
    const center=y+(below?30:mobile?-88:-95)
    if(center-20<frame.top+4||center+20>frame.height-3)continue
    let left=Math.max(frame.left+8,x-max/2),right=Math.min(frame.width-8,x+max/2)
    for(const r of rects){
      if(center+20<=r.top||center-20>=r.bottom)continue
      if(r.left>x)right=Math.min(right,r.left)
      else left=Math.max(left,r.right)
    }
    if(x>=left&&x<=right&&right-left>=94)slots.push({below,width:right-left,offset:(left+right)/2-x,center})
  }
  return slots.sort((a,b)=>Math.min(b.width,218)-Math.min(a.width,218))[0]
}

export function spreadPins(list, project, area, selected, reserved, mobile,rects=[]) {
  const chosen = []
  const spacing = mobile ? 76 : 112
  const limit = mobile ? 9 : Math.min(25, Math.max(9, Math.floor(area.width*area.height/48000)))
  const queue = selected ? [selected,...list.filter(p=>p.id!==selected.id)] : list
  for (const p of queue) {
    const {x,y} = project(p)
    if (p !== selected) {
      if (x < area.left+24 || x > area.width-30 || y < area.top+48 || y > area.height-32) continue
      if (x > area.width-84 && y > area.height-165 || coversControl(rects,x,y-23,48,54)) continue
      if (reserved.some(r => Math.hypot(x-r.x, y-22-r.y)<r.gap)) continue
    }
    if(p===selected) reserved.push({x,y:y-84,gap:mobile?96:115})
    reserved.push({x,y:y-22,gap:spacing})
    chosen.push(p)
    if (chosen.length>=limit) break
  }
  return chosen
}
