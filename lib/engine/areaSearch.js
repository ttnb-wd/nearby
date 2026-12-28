import { distance } from './places.js'
import districts from './yangonDistricts.js'

const kinds = {
  hotel: ['hotels', 'ဟိုတယ်', 'ဟော်တယ်', 'ဟိုတဲ'],
  restaurant: ['restaurants', 'စားသောက်ဆိုင်', 'စားစရာ', 'ထမင်းဆိုင်', 'အစားအသောက်ဆိုင်'],
  bar: ['bars', 'pub', 'pubs', 'ဘား', 'ဘားဆိုင်', 'အရက်ဘား', 'ဘီယာဆိုင်'],
  bus_stop: ['bus stop', 'bus stops', 'busstop', 'busstops', 'bus', 'buses', 'ybs stop', 'ybs stops',
    'မှတ်တိုင်', 'ကားမှတ်တိုင်', 'ဘတ်စ်ကားမှတ်တိုင်', 'ဘတ်စ်မှတ်တိုင်', 'ဘတ်စကားမှတ်တိုင်', 'ဘတ်စ်ကားဂိတ်', 'ybs မှတ်တိုင်'],
  street: ['streets', 'road', 'roads', 'လမ်း', 'လမ်းတွေ', 'လမ်းများ', 'လမ်းအမည်'],
  cinema: ['cinemas', 'movie theater', 'movie theaters', 'movie theatre', 'movie theatres', 'movies', 'movie', 'cineplex',
    'ရုပ်ရှင်ရုံ', 'ရုပ်ရှင်ရုံကြီး', 'ရုပ်ရှင်'],
  shop: ['shops', 'store', 'stores', 'shopping', 'ဆိုင်', 'ဆိုင်ခန်း', 'ဆိုင်တန်း', 'ဈေးဆိုင်', 'အရောင်းဆိုင်', 'စတိုးဆိုင်', 'စတိုး'],
  cafe: ['cafes', 'café', 'cafés', 'coffee shop', 'coffee shops', 'coffee', 'ကော်ဖီဆိုင်', 'ကော်ဖီ', 'ကဖေး'],
  pharmacy: ['pharmacies', 'drugstore', 'drugstores', 'drug store', 'ဆေးဆိုင်', 'ဆေးဝါးဆိုင်'],
  supermarket: ['supermarkets', 'super market', 'super markets', 'စူပါမားကတ်', 'စူပါမားကက်', 'စူပါမားကပ်'],
  bank: ['banks', 'ဘဏ်', 'ဘဏ်ခွဲ'],
  hospital: ['hospitals', 'ဆေးရုံ', 'ဆေးရုံကြီး'],
  clothing: ['clothing shop','clothing stores','clothing store','clothes','clothes shop','အထည်ဆိုင်','အဝတ်အစားဆိုင်'],
  convenience: ['convenience store','grocery store','minimart','mini mart','ကုန်စုံဆိုင်','မီနီမတ်'],
  phone: ['phone shop','mobile phone shop','mobile phone','ဖုန်းဆိုင်','ဖုန်းအရောင်းဆိုင်'],
  bakery: ['bakeries','မုန့်ဆိုင်','မုန့်ဖုတ်ဆိုင်'],
  clinic: ['clinics','ဆေးခန်း'],
  fuel: ['fuel station','petrol station','gas station','ဆီဆိုင်','စက်သုံးဆီဆိုင်'],
  mall: ['shopping mall','shopping center','shopping centre','ဈေးဝယ်စင်တာ'],
  market: ['marketplace','markets','ဈေး'],
  school: ['schools','ကျောင်း','စာသင်ကျောင်း'],
  university: ['universities','တက္ကသိုလ်']
}
const clean = input => typeof input !== 'string' ? '' : input.normalize('NFKC')
  .replace(/[\u200b-\u200d\u2060\ufeff]/g, '').replace(/စျေး/g, 'ဈေး')
  .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
const key = input => clean(input).toLowerCase().replaceAll(' ', '')
const singular = text => text.replace(/(?:များ|တွေ|တို့)$/u, '').trim()
const terms = Object.entries(kinds).flatMap(([category, words]) =>
  [category, ...words].map(word => [clean(word), category])).sort((a, b) => b[0].length - a[0].length)
const categories = new Map(terms.map(([word, kind]) => [key(word), kind]))

export function categoryForQuery(input) {
  return categories.get(key(singular(clean(input)))) || ''
}

const retail = /(?: (?:shop|store)|^bookshop|^bakery|^confectionery|^florist|^greengrocer|^optician|^supermarket|^shopping mall|^pastry)$/u
// Local extracts have thousands of places but only a few dozen distinct labels.
const labels = new Map()
function classify(value) {
  if (labels.has(value)) return labels.get(value)
  const label = clean(value).toLowerCase()
  const category = categories.get(key(singular(label))) || ''
  const shop = retail.test(label) && !['tea shop', 'coffee shop'].includes(label)
  const result = {category, shop}
  if (labels.size < 512 && typeof value === 'string') labels.set(value, result)
  return result
}

export function matchesCategory(place, category) {
  if (!place) return false
  if (!category) return true
  const kind = Object.hasOwn(kinds, category) ? category : categoryForQuery(category)
  if (!kind) return place.category === category || place.kind === category
  if (place.category === kind || place.kind === kind) return true
  if (kind === 'shop' && place.shop && place.shop !== 'no') return true
  const label = classify(place.typeLabel || place.kind || place.category)
  return label.category === kind || kind === 'shop' && label.shop
}

const aliases = {
  Sanchaung: ['san chung', 'san chaug', 'san chowng', 'စမ်းချောင်'],
  Kyeemyindaing: ['kyimyindaing', 'kyimyindine', 'kyeemyindine', 'kyimyintdaing', 'ကြည့်မြင်တိုင်'],
  Kamaryut: ['kamayut', 'kamayud'],
  Ahlone: ['alon', 'ahlon'],
  Botahtaung: ['botahtung', 'botataung', 'ဗိုလ်တစ်ထောင်'],
  Tamwe: ['tamway', 'tarmwe'],
  Thingangyun: ['thingangyunn', 'thingangyunne', 'သင်္ကန်းကျွန်း'],
  Mayangone: ['mayangon', 'mayangoun'],
  Mingalartaungnyunt: ['mingalataungnyunt', 'mingalar taung nyun', 'မင်္ဂလာတောင်ညွန့်', 'မင်္ဂလာတောင်ညွှန့်'],
  'South Okkalapa': ['south okkala', 'တောင်ဥက္ကလာ'],
  'North Okkalapa': ['north okkala', 'မြောက်ဥက္ကလာ'],
  'Dagon Myothit (South)': ['south dagon', 'dagon south', 'တောင်ဒဂုံ', 'ဒဂုံတောင်'],
  'Dagon Myothit (North)': ['north dagon', 'dagon north', 'မြောက်ဒဂုံ', 'ဒဂုံမြောက်'],
  'Dagon Myothit (East)': ['east dagon', 'dagon east', 'အရှေ့ဒဂုံ', 'ဒဂုံအရှေ့'],
  'Dagon Myothit (Seikkan)': ['dagon seikkan', 'ဒဂုံဆိပ်ကမ်း'],
  'Hlaingtharya (East)': ['east hlaingthaya', 'hlaingthaya east', 'လှိုင်သာယာအရှေ့'],
  'Hlaingtharya (West)': ['west hlaingthaya', 'hlaingthaya west', 'လှိုင်သာယာအနောက်'],
  Dala: ['dalla'], Shwepyithar: ['shwepyitha'],
  Lanmadaw: ['lanmataw'], Twantay: ['twante']
}
const byName = new Map()
for (const d of districts) {
  for (const name of [d.name, d.nameLocal, ...(aliases[d.name] || [])]) byName.set(key(name), d)
}
// The common name Hlaingthaya refers to both present-day townships.
const east = byName.get('hlaingtharyaeast'), west = byName.get('hlaingtharyawest')
const both = {
  name: 'Hlaingtharya', nameLocal: 'လှိုင်သာယာ', lat: east.lat, lon: east.lon,
  rings: [...east.rings, ...west.rings],
  bbox: east.bbox.map((v, i) => i < 2 ? Math.min(v, west.bbox[i]) : Math.max(v, west.bbox[i]))
}
for (const name of [both.name, both.nameLocal, 'hlaingthaya']) byName.set(key(name), both)

export function resolveDistrict(area) {
  const value = key(area)
  const name = value.replace(/(?:myanmar|မြန်မာ(?:နိုင်ငံ)?)$/u, '')
    .replace(/^(?:yangon|ရန်ကုန်(?:တိုင်းဒေသကြီး|မြို့|တိုင်း)?)/u, '')
    .replace(/(?:yangon|ရန်ကုန်(?:တိုင်းဒေသကြီး|မြို့|တိုင်း)?)$/u, '')
    .replace(/(?:township|tsp|မြို့နယ်|မြို့)$/u, '')
  return byName.get(value) || byName.get(name) || null
}

function intent(category, area, selected) {
  if (selected && selected !== category) return null
  const term = area.trim().replace(/^(?:in|at|near|around) +/i, '')
    .replace(/(?:ထဲမှာရှိတဲ့|မှာရှိတဲ့|ထဲက|အတွင်းရှိ|အတွင်း|ထဲမှာ|ထဲ|မှာ|တွင်|ရှိ|က)$/u, '').trim()
  if (!term || (category === 'street' && /\p{N}/u.test(term))) return null
  return { category, area: term, district: resolveDistrict(term) }
}

// Match whole English words. Burmese categories can touch a township name on
// either side. Long category phrases must take precedence over suffixes like ဆိုင်.
export function parseAreaQuery(input, category = '') {
  const text = singular(clean(input))
  if (!text || categoryForQuery(text)) return null
  const selected = categoryForQuery(category)
  if (selected && resolveDistrict(text)) return intent(selected, text, selected)
  const lower = text.toLowerCase()
  for (const [word, kind] of terms) {
    if (lower.endsWith(word) && (/[\u1000-\u109f]/u.test(word) || !/[a-z0-9]/.test(lower.at(-word.length - 1)))) {
      return intent(kind, text.slice(0, -word.length), selected)
    }
    if (lower.startsWith(word) && word !== 'လမ်း' &&
        (/[\u1000-\u109f]/u.test(word) || !/[a-z0-9]/.test(lower[word.length]))) {
      return intent(kind, text.slice(word.length).replace(/^(?:တွေ|များ)/u, ''), selected)
    }
  }
  return selected ? intent(selected, text, selected) : null
}

// Decode only townships the user asks about. Each polygon can have holes.
const boundaries = new WeakMap()
function decode(ring) {
  const coords = []
  let index = 0
  while (index < ring.length) {
    let shift = 0, code = 0, b
    do {
      b = ring.charCodeAt(index++) - 63
      code |= (b & 31) << shift
      shift += 5
    } while (b >= 32)
    const delta = (code & 1) ? ~(code >> 1) : code >> 1
    coords.push((coords.at(-2) || 0) + delta)
  }
  return coords
}

function inside(ring, x, y) {
  let hit = false
  for (let i = 2; i < ring.length; i += 2) {
    const ax = ring[i-2], ay = ring[i-1], bx = ring[i], by = ring[i+1]
    if ((ay > y) !== (by > y) && x < ax + (y - ay) * (bx - ax) / (by - ay)) hit = !hit
  }
  return hit
}

export function inDistrict(place, district) {
  if (!Number.isFinite(place?.lat) || !Number.isFinite(place?.lon) || !district?.rings) return false
  const [west, south, east, north] = district.bbox
  if (place.lon < west || place.lon > east || place.lat < south || place.lat > north) return false
  if (!boundaries.has(district)) boundaries.set(district, district.rings.map(poly => poly.map(decode)))
  const x = place.lon * 1e6, y = place.lat * 1e6
  return boundaries.get(district).some(poly => inside(poly[0], x, y) && !poly.slice(1).some(hole => inside(hole, x, y)))
}

export function searchArea(places, parsed, origin) {
  if (!Array.isArray(places) || !parsed?.district || !parsed.category) return []
  const start = Number.isFinite(origin?.lat) && Number.isFinite(origin?.lon) ? origin : parsed.district
  return places.filter(p => inDistrict(p, parsed.district) && matchesCategory(p, parsed.category))
    .map(p => ({ ...p, d: distance(start, p) })).sort((a, b) => a.d - b.d)
}
