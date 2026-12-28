import { distance } from './places.js'
import {matchesCategory} from './areaSearch.js'

const cache = new WeakMap()
function clean(value) {
  if (typeof value!=='string' || !value) return ''
  let s = value.toLowerCase()
  if (/[^\x00-\x7f]/.test(s)) {
    s = s.normalize('NFKC').replace(/[\u200b-\u200d\u2060\ufeff]/g,'').replace(/စျေး/g,'ဈေး')
      .replace(/[၀-၉]/g,c=>String(c.charCodeAt(0)-0x1040))
      .replace(/[^\p{L}\p{M}\p{N}]+/gu,' ')
  } else s = s.replace(/[^a-z0-9]+/g,' ')
  if (/\d/.test(s)) s=s.replace(/(\d+)/g,' $1 ').replace(/ +/g,' ')
  return s.trim()
}
const compact = s => s.replaceAll(' ','')

// Aliases describe the record's existing type. A stop named after a hospital
// is not itself a hospital, and a place of worship need not be a pagoda.
const groups = [
  ['bus stop','bus stops','busstop','bus','buses','ကားမှတ်တိုင်','ဘတ်စ်ကားမှတ်တိုင်','ဘတ်စ်မှတ်တိုင်','မှတ်တိုင်','မှတ်တိုင်များ'],
  ['hotel','hotels','ဟိုတယ်','ဟိုတယ်များ'],
  ['restaurant','restaurants','စားသောက်ဆိုင်','စားသောက်ဆိုင်များ','စားစရာ','စားသောက်ဆိုင်တွေ'],
  ['bar','bars','pub','pubs','ဘား','ဘားဆိုင်','အရက်ဘား'],
  ['cafe','cafes','café','coffee shop','coffee shops','ကော်ဖီဆိုင်','ကဖေး'],
  ['tea shop','tea house','လက်ဖက်ရည်ဆိုင်'],
  ['bus station','bus terminal','ကားဂိတ်','အဝေးပြေးကားဂိတ်'],
  ['hospital','hospitals','ဆေးရုံ'],
  ['clinic','clinics','ဆေးခန်း'],
  ['pharmacy','pharmacies','drugstore','ဆေးဆိုင်','ဆေးဝါးဆိုင်'],
  ['bank','banks','ဘဏ်'],
  ['atm','atms','ငွေထုတ်စက်'],
  ['school','schools','ကျောင်း','စာသင်ကျောင်း'],
  ['university','universities','တက္ကသိုလ်'],
  ['market','marketplace','markets','ဈေး'],
  ['supermarket','supermarkets','စူပါမားကတ်'],
  ['shopping mall','mall','shopping centre','shopping center','ဈေးဝယ်စင်တာ'],
  ['park','parks','ပန်းခြံ'],
  ['fuel','fuel station','gas station','petrol station','စက်သုံးဆီဆိုင်','ဆီဆိုင်'],
  ['airport','airports','လေဆိပ်'],
  ['railway station','train station','ဘူတာရုံ','ရထားဘူတာ'],
  ['place of worship','places of worship','ဘာသာရေးအဆောက်အအုံ'],
  ['pagoda','pagodas','ဘုရားစေတီ','စေတီ','စေတီတော်'],
  ['city','cities','မြို့'],
  ['town','towns'],
  ['street','streets','လမ်းများ'],
  ['monastery','monasteries','ဘုန်းကြီးကျောင်း'],
  ['mosque','mosques','ဗလီ'],
  ['church','churches','ဘုရားကျောင်း'],
  ['cinema','cinemas','movie','movies','movie theater','movie theatre','ရုပ်ရှင်ရုံ','ရုပ်ရှင်'],
  ['clothing shop','အဝတ်အစားဆိုင်','အထည်ဆိုင်','clothing store'],
  ['convenience store','ကုန်စုံဆိုင်','mini mart','grocery store'],
  ['mobile phone shop','phone shop','ဖုန်းဆိုင်','ဖုန်းအရောင်းဆိုင်'],
  ['bakery','bakeries','မုန့်ဆိုင်','မုန့်ဖုတ်ဆိုင်'],
  ['post office','စာတိုက်']
]
const types = new Map(groups.flatMap(group=>group.map(word=>[word,group[0]])))
const words = [...types.keys()].sort((a,b)=>b.length-a.length)
// Myanmar category suffixes can be attached directly to a name.
const suffix = new RegExp('(' + words.filter(w=>/^[\u1000-\u109f]/u.test(w)).join('|') + ')$','u')
function intent(query) {
  const single=query.replace(/(တွေ|များ)$/u,'').trim()
  if(single!==query&&types.has(single))return {type:types.get(single),term:''}
  const direct = types.get(query)
  if (direct) return {type:direct,term:''}
  for (const word of words) {
    if (query.endsWith(' '+word)) return {type:types.get(word),term:query.slice(0,-word.length-1)}
    if (query.startsWith(word+' ')) return {type:types.get(word),term:query.slice(word.length+1)}
  }
  const match = query.match(suffix)
  return match ? {type:types.get(match[1]),term:query.slice(0,match.index).trim()} : {term:query}
}

const typeCache = new Map()
function typeFor(place) {
  const key = place.category+'|'+place.typeLabel
  if (!typeCache.has(key)) {
    const kind = clean(place.category), label = clean(place.typeLabel)
    typeCache.set(key,types.get(kind) || types.get(label) || label || kind)
  }
  return typeCache.get(key)
}

function index(place) {
  const known = cache.get(place)
  if (known) return known
  const type = typeFor(place)
  const names = [place.name,place.nameLocal,...(Array.isArray(place.aliases) ? place.aliases : [])].map(clean).filter(Boolean)
  const titles = names.map(compact)
  for (const name of names) {
    if (type && name.endsWith(' '+type)) titles.push(compact(name.slice(0,-type.length-1)))
    if (type==='bus stop' && name.endsWith('မှတ်တိုင်')) titles.push(compact(name.slice(0,-'မှတ်တိုင်'.length)))
  }
  const address = typeof place.address==='object' ? Object.values(place.address || {}) : [place.address]
  const context = clean([...address,place.street,place.township,place.suburb,place.district,place.locality,
    place.area,place.city,place.state,place.country,place.cuisine,place.ref,place.network,place.operator].filter(Boolean).join(' '))
  const data = {type,titles,all:titles.join('|')+'|'+compact(context)+'|'+compact(type),text:names.join(' ')+' '+context}
  cache.set(place,data)
  return data
}

function score(data,q) {
  const {type,titles,all,text} = data
  if (!all.includes(q.tokens[0])) return -1
  // Avoid matching e.g. YBS 1 to YBS 115 or 11.
  if (q.numbers.length && q.numbers.some(n=>!(' '+text+' ').includes(' '+n+' '))) return -1
  if (q.line && !titles.some(t=>t.includes(q.full))) return -1
  // A category word can be part of a literal address, e.g. Park Lane.
  if (q.type && q.type!==type) return all.includes(q.full) ? 6 : -1
  if (titles.includes(q.full)) return ['city','town'].includes(type)?0:1
  if (titles.includes(q.tight)) return 1
  if (q.tokens.length>1 && titles.includes(q.withoutArea) && all.includes(q.tokens.at(-1))) return 1
  if (titles.some(t=>t.startsWith(q.tight))) return 2
  if (titles.some(t=>t.includes(q.tight))) return 3
  if (q.tokens.length>1 && q.tokens.every(t=>titles.some(name=>name.includes(t)))) return 4
  return q.tokens.every(t=>all.includes(t)) ? 5 : -1
}

export function searchLocal(places,query,origin,category='') {
  const value = clean(query)
  if (!value || !Array.isArray(places) || !Number.isFinite(origin?.lat) || !Number.isFinite(origin?.lon)) return []
  const q = intent(value)
  q.full = compact(value)
  q.tight = compact(q.term)
  q.tokens = q.term.split(' ')
  q.withoutArea = q.tokens.slice(0,-1).join('')
  // A bare street number is a road lookup. While map files load, do
  // not offer a business thousands of blocks away based on its address.
  const numbered=!category&&/^(?:\d+ (?:(?:st|nd|rd|th) )?(?:လမ်း|street|st)|(?:လမ်း|street|st) \d+)$/.test(value)
  const number=numbered?value.match(/\d+/)[0]:null
  q.line = /^ybs \d+$/.test(value)
  q.numbers = q.tokens.filter(t=>/^\d+$/.test(t))
  const matches = []
  for (const p of places) {
    if (!p || (category && !matchesCategory(p,category)) || !Number.isFinite(p.lon) || !Number.isFinite(p.lat) ||
        Math.abs(p.lon)>180 || Math.abs(p.lat)>85.05112878) continue
    if(numbered){
      if(typeFor(p)!=='street')continue
      const names=[p.name,p.nameLocal,...(Array.isArray(p.aliases)?p.aliases:[])].map(clean)
      if(!names.some(n=>n.split(' ').includes(number)))continue
      const exact=names.some(n=>n.replace(/^(?:လမ်း|street|st) | (?:(?:st|nd|rd|th) )?(?:လမ်း|street|st)$/gu,'')===number)
      matches.push({place:p,rank:exact?1:2,d:distance(origin,p)})
      continue
    }
    const rank = q.term ? score(index(p),q) : typeFor(p)===q.type ? 0 : -1
    if (rank>=0) matches.push({place:p,rank,d:distance(origin,p)})
  }
  matches.sort((a,b)=>a.rank-b.rank || a.d-b.d)
  return matches.map(({place,d})=>({...place,d}))
}

// Warm the text index in small idle slices, without delaying the first map.
export function warmSearch(places){
  if(!globalThis.requestIdleCallback)return
  let next=0,task
  function batch(deadline){
    while(next<places.length&&deadline.timeRemaining()>2)index(places[next++])
    if(next<places.length)task=requestIdleCallback(batch)
  }
  task=requestIdleCallback(batch)
  return ()=>cancelIdleCallback(task)
}
