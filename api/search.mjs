const origins = new Set(['https://ttnb-wd.github.io', 'https://nearby-routing-ttndwd.vercel.app'])
const tags = {
  hotel: ['tourism:hotel'], restaurant: ['amenity:restaurant'], bar: ['amenity:bar', 'amenity:pub'],
  bus_stop: ['highway:bus_stop'], cinema: ['amenity:cinema'], shop: ['shop'],
  supermarket: ['shop:supermarket'], cafe: ['amenity:cafe'], pharmacy: ['amenity:pharmacy'],
  hospital: ['amenity:hospital'], bank: ['amenity:bank'], clinic: ['amenity:clinic'],
  atm: ['amenity:atm'], market: ['amenity:marketplace'], mall: ['shop:mall'],
  school: ['amenity:school'], university: ['amenity:university'], fuel: ['amenity:fuel'],
  park: ['leisure:park'], airport: ['aeroway:aerodrome'], bus_station: ['amenity:bus_station'],
  railway_station: ['railway:station'], convenience: ['shop:convenience']
}
const properties = ['osm_type','osm_key','osm_value','type','name','housenumber','street',
  'locality','district','city','county','state','postcode','country']
const clients = new Map()
let windowEnd = 0, total = 0

// Per warm instance. Retain only short-lived request counters, never the query.
function admit(headers, time) {
  if (time >= windowEnd) {
    windowEnd = time + 60_000
    total = 0
  }
  for (const [ip, entry] of clients) if (time >= entry.until) clients.delete(ip)
  const ip = String(headers['x-real-ip'] || headers['x-forwarded-for'] || 'unknown').split(',')[0].trim()
  const entry = clients.get(ip) || { count: 0, until: time + 60_000, next: 0 }
  if (total >= 30 || entry.count >= 10 || time < entry.next) return false
  entry.count++
  entry.next = time + 2_000
  clients.set(ip, entry)
  total++
  return true
}

function searchURL(body) {
  if (!body || typeof body.q !== 'string' || typeof body.category !== 'string' ||
      Object.keys(body).length !== 2) return
  const q = body.q.trim().replace(/\s+/g, ' ')
  const category = body.category
  if (!q || q.length > 160 || /[\u0000-\u001f\u007f]/.test(q) ||
      /^[+-]?[0-9၀-၉]{1,3}(?:\.[0-9၀-၉]+)?(?:\s*[,၊;]\s*|\s+)[+-]?[0-9၀-၉]{1,3}(?:\.[0-9၀-၉]+)?$/.test(q)) return
  if (category && category !== 'street' && !Object.hasOwn(tags, category)) return
  const url = new URL('https://photon.komoot.io/api/')
  url.searchParams.set('q', q)
  url.searchParams.set('lang', /[\u1000-\u109f]/.test(q) ? 'default' : 'en')
  url.searchParams.set('limit', '12')
  if (category === 'street') url.searchParams.set('layer', 'street')
  else if (category) for (const tag of tags[category]) url.searchParams.append('osm_tag', tag)
  return url
}

function publicFeatures(data) {
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) return
  const features = []
  for (const feature of data.features.slice(0, 12)) {
    const p = feature?.properties
    const xy = feature?.geometry?.coordinates
    if (feature?.type !== 'Feature' || feature.geometry?.type !== 'Point' || !Array.isArray(xy) ||
        !Number.isFinite(xy[0]) || Math.abs(xy[0]) > 180 || !Number.isFinite(xy[1]) || Math.abs(xy[1]) > 85.05112878 ||
        !Number.isSafeInteger(p?.osm_id) || p.osm_id <= 0 || !['N','W','R'].includes(p.osm_type)) continue
    const fields = { osm_id: p.osm_id }
    for (const field of properties) if (typeof p[field] === 'string') fields[field] = p[field].slice(0, 230)
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: xy.slice(0, 2) }, properties: fields })
  }
  return { type: 'FeatureCollection', features }
}

export default async function handler(req, res) {
  const origin = req.headers.origin
  const fail = status => res.status(status).json({ code: 'Unavailable' })
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  res.setHeader('Vary', 'Origin')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (!origins.has(origin)) return fail(403)
  res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Max-Age', '3600')
  if (req.method === 'OPTIONS') return res.status(204).end()
  if (req.method !== 'POST') return fail(405)
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return fail(415)
  if (Number(req.headers['content-length']) > 1024) return fail(413)
  let url
  try { url = searchURL(req.body) } catch { return fail(400) }
  if (!url) return fail(400)
  if (!admit(req.headers, Date.now())) return fail(429)
  try {
    const response = await fetch(url, {
      cache: 'no-store', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(9_000),
      headers: { Accept: 'application/json', 'User-Agent': 'Nearby/1.0 (+https://ttnb-wd.github.io/nearby/)' }
    })
    if (!response.ok) return fail(response.status === 429 ? 429 : 502)
    const result = publicFeatures(await response.json())
    if (!result) return fail(502)
    return res.status(200).json(result)
  } catch { return fail(502) }
}
