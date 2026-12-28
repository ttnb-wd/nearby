import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'

// A single immutable table per warm instance. Search the UTF-8 bytes directly
// so 200k+ records don't turn into a separate JS object graph or query cache.
let pending
async function load() {
  const file = await readFile(new URL('./cities.gz', import.meta.url))
  if (file.length > 8 * 1024 * 1024) throw Error('Oversized city index')
  const data = gunzipSync(file, { maxOutputLength: 24 * 1024 * 1024 })
  const start = data.indexOf(10) + 1
  if (start < 2 || start > 500000 || data.at(-1) !== 10) throw Error('Invalid city index')
  const header = JSON.parse(data.toString('utf8', 0, start))
  const codes = new Map()
  for (const [cc, name] of Object.entries(header.countries)) {
    codes.set(fold(cc), cc)
    codes.set(fold(name), cc)
  }
  for (const [name, cc] of Object.entries({
    uk:'GB', usa:'US', 'United States of America':'US', uae:'AE', burma:'MM',
    'မြန်မာ':'MM', 'မြန်မာနိုင်ငံ':'MM', 'ထိုင်း':'TH', 'ထိုင်းနိုင်ငံ':'TH'
  })) codes.set(fold(name), cc)
  return {header, data, start, codes}
}

// Match scripts/build_world_cities.py, including Myanmar vowel marks.
function fold(text) {
  return text.trim().replace(/မြို့$/u, '').normalize('NFKD').toLowerCase()
    .replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{M}\p{N}]/gu, '')
}

function search({header, data, start}, key, country, limit) {
  // The generator orders records by descending population. Only search
  // tab-prefixed keys, then keep the first N exact and first N prefix hits.
  const needle = Buffer.from('\t' + key)
  const exact = [], prefix = []
  let pos = start
  while (exact.length < limit && (pos = data.indexOf(needle, pos)) !== -1) {
    const next = data[pos + needle.length]
    if (prefix.length === limit && next !== 9 && next !== 10) {
      pos += needle.length
      continue
    }
    const begin = data.lastIndexOf(10, pos) + 1
    const end = data.indexOf(10, pos)
    const [record, ...names] = data.toString('utf8', begin, end).split('\t')
    pos = end + 1
    const [id, cc, admin, lat, lon, name] = record.split('|')
    if (country && cc !== country) continue
    const matches = names.includes(key) ? exact : prefix
    if (matches.length === limit) continue
    const area = [...new Set([header.areas[cc + '.' + admin], header.countries[cc]].filter(Boolean))].join(', ')
    matches.push({id:'geonames/' + id, name, lat:+lat, lon:+lon, category:'place', typeLabel:'City', area, country:cc})
  }
  return exact.concat(prefix).slice(0, limit)
}

export async function worldCities({query, country, limit = 5} = {}) {
  if (typeof query !== 'string' || query.length > 120 || /\p{Cc}/u.test(query) ||
      (country !== undefined && (typeof country !== 'string' || !/^[a-z]{2}$/i.test(country)))) {
    return {places:[], status:'invalid_query'}
  }
  const [city, suffix, extra] = query.split(/[,၊]/u)
  const key = fold(city)
  if (!/\p{L}/u.test(key) || extra !== undefined || (suffix !== undefined && !suffix.trim())) {
    return {places:[], status:'invalid_query'}
  }
  pending ??= load().catch(error => { pending = undefined; throw error })
  const db = await pending
  const cc = country?.toUpperCase()
  const qualifier = suffix && db.codes.get(fold(suffix))
  const {dataAsOf, sourceUrl, attribution} = db.header
  const count = Number.isInteger(limit) ? Math.min(10, Math.max(1, limit)) : 5
  // Never drop an unrecognized or conflicting country and return a different place.
  const places = (suffix && !qualifier) || (cc && qualifier && cc !== qualifier)
    ? [] : search(db, key, cc || qualifier, count)
  return {places, status:places.length ? 'ok' : 'no_results', source:'GeoNames cities500',
    dataAsOf, sourceUrl, attribution}
}
