import {categoryForQuery,matchesCategory,parseAreaQuery,searchArea} from './areaSearch.js'
import {searchLocal} from './localSearch.js'
import {distance,normalName} from './places.js'

// Independently listed property missing in the OSM extract. This is a public
// directory pin, not an OSM feature or a claim about the entrance or opening.
export const directory=[{
  id:'directory/hotel-sanchaung', name:'Hotel Sanchaung',nameLocal:'ဟိုတယ် စမ်းချောင်း',
  category:'hotel',source:'directory',area:'Sanchaung',address:'68–70 Baho Road, Sanchaung, Yangon',
  aliases:['Hotel San Chaung','စမ်းချောင်းဟိုတယ်','ဟိုတယ်စမ်းချောင်း','Hotel စမ်းချောင်း'],
  lat:16.8014,lon:96.13007,
  listing:'https://myanmar.worldplaces.me/review/95225346-hotel-sanchaung.html'
}]
function unique(rows) {
  const names=new Map(),ids=new Set()
  return rows.filter(row=>{
    if(ids.has(row.id))return false
    ids.add(row.id)
    if(row.category==='bus_stop'||row.typeLabel==='Street')return true
    if(row.category==='hotel'&&/^(?:phone kyi kyaung|ဘုန်းကြီးကျောင်း)$/iu.test(row.name.trim()))return false
    const name=row.category==='hotel'?normalName(row.name).replace(/hotel$/u,''):normalName(row.name)
    const key=row.category+'|'+name
    const other=names.get(key)
    if(other&&distance(row,other)<(row.category==='hotel'&&name?55:10))return false
    names.set(key,row)
    return true
  })
}

export function cityFor(places,area){
  if(!area)return null
  const key=normalName(area).replace(/(မြို့|city)$/u,'')
  if(!key)return null
  const matches=places.filter(p=>['City','Town'].includes(p.typeLabel)&&
    [p.name,p.nameLocal,...(p.aliases||[])].some(n=>n&&normalName(n).replace(/(မြို့|city)$/u,'')===key))
  return matches.length===1?matches[0]:null
}

export function searchRecords(places,input,origin,category='',nearest=false,target=null) {
  const kind=categoryForQuery(input),area=parseAreaQuery(input,category)
  if(area?.district){
    const rows=unique(searchArea(places,area,origin))
    if(!nearest) {
      const key=normalName(input)
      const exact=p=>[p.name,p.nameLocal,...(p.aliases||[])].some(n=>n&&normalName(n)===key)
      rows.sort((a,b)=>Number(exact(b))-Number(exact(a)))
    }
    return rows.map(p=>({...p,area:area.district.name}))
  }
  const anchor=target||cityFor(places,area?.area)
  if(kind||anchor&&area){
    if(category&&kind&&category!==kind)return []
    const type=kind||area.category
    const rows=places.filter(p=>matchesCategory(p,type))
      .map(p=>({...p,d:distance(origin,p),...(anchor?{toCenter:distance(anchor,p),centerLabel:anchor.name}:{})}))
    rows.sort((a,b)=>anchor&&!nearest?a.toCenter-b.toCenter:a.d-b.d)
    return unique(rows)
  }
  return unique(searchLocal(places,input,origin,category))
}

// Keep the directory's Burmese and English spellings on a mapped business
// when the same property is covered by the current place release.
export function includeDirectory(places){
  const rows=places.slice()
  for(const item of directory){
    const name=normalName(item.name)
    const idx=rows.findIndex(p=>p.category===item.category&&normalName(p.name)===name&&distance(item,p)<55)
    if(idx===-1){rows.unshift(item);continue}
    const p=rows[idx]
    rows[idx]={...p,nameLocal:p.nameLocal||item.nameLocal,aliases:[...new Set([...(p.aliases||[]),...item.aliases])]}
  }
  return rows
}
