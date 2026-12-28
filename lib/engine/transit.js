import {distance} from './places.js'

const MAX_WALK = 600
const cache = new WeakMap()
const valid = p => Number.isFinite(p?.lat) && Math.abs(p.lat)<=90 &&
  Number.isFinite(p.lon) && Math.abs(p.lon)<=180

// Each sequence is a single directed section of one OSM relation. Never join
// fragments by line number, reverse their order, or combine same-name stops.
function network(data) {
  if (!Array.isArray(data?.stops) || !Array.isArray(data.routes)) return
  if (cache.has(data)) return cache.get(data)
  const refs = data.stops.map(()=>new Set())
  const routes = []
  for (const r of data.routes) {
    if (!r?.ref || !r.headsign || !Array.isArray(r.stops) || r.stops.length<2) continue
    const indices = r.stops
    const stops = indices.map(i=>data.stops[i])
    if (!stops.every(s=>valid(s) && s.id && s.name)) continue
    const lengths = [0]
    for (let i=1;i<stops.length;i++) {
      lengths.push(lengths[i-1]+distance(stops[i-1],stops[i]))
      refs[indices[i-1]].add(r.ref)
    }
    routes.push({route:r,indices,stops,lengths})
  }
  const result = {routes,refs}
  cache.set(data,result)
  return result
}

// Nearby departure points are a separate fallback, never a claimed connection.
export function nearbyStops(data,origin) {
  const graph = network(data)
  if (!graph || !valid(origin)) return []
  const hits = []
  for (let i=0;i<data.stops.length;i++) {
    if (!graph.refs[i].size) continue
    const p = data.stops[i], d = distance(origin,p)
    if (d<=MAX_WALK) hits.push({...p,d,refs:[...graph.refs[i]].sort((a,b)=>Number(a)-Number(b))})
  }
  return hits.sort((a,b)=>a.d-b.d).slice(0,5)
}

function leg({line,i,j}) {
  const {ref,headsign,relationId,variant} = line.route
  const stops = line.stops.slice(i,j+1)
  return {ref,headsign,relationId,variant,from:stops[0],to:stops.at(-1),stops}
}

export function findBuses(data,origin,destination) {
  const graph = network(data)
  if (!graph || !valid(origin) || !valid(destination)) return []
  const direct = distance(origin,destination)
  if (!direct) return []
  const access = data.stops.map(s=>valid(s) ? distance(s,origin) : Infinity)
  const egress = data.stops.map(s=>valid(s) ? distance(s,destination) : Infinity)
  const best = new Map(), starts = [], ends = []

  function consider(first,second) {
    const last = second || first
    const walkStart = access[first.line.indices[first.i]]
    const walkEnd = egress[last.line.indices[last.j]]
    const walk = walkStart+walkEnd
    if (walk>=direct) return
    const ride = first.line.lengths[first.j]-first.line.lengths[first.i] +
      (second ? second.line.lengths[second.j]-second.line.lengths[second.i] : 0)
    // Stop-to-stop lengths are only a ranking proxy. No timetable is available.
    if (ride+walk>direct*2.5+500) return
    const score = walk+ride*0.15
    const key = first.line.route.ref + '/' + (second?.line.route.ref || '')
    if (best.has(key) && best.get(key).score<=score) return
    best.set(key,{score,first,second,walkStart,walkEnd})
  }

  for (const line of graph.routes) {
    const {indices} = line
    for (let i=0;i<indices.length;i++) {
      if (i && egress[indices[i]]<=MAX_WALK) ends.push({line,j:i})
      if (i===indices.length-1 || access[indices[i]]>MAX_WALK) continue
      starts.push({line,i})
      for (let j=i+1;j<indices.length;j++) {
        if (egress[indices[j]]<=MAX_WALK) consider({line,i,j})
      }
    }
  }
  if (!best.size && starts.length && ends.length) {
    // A transfer is possible only at the same physical platform in both
    // sequences. Proximity alone does not establish a safe interchange.
    const changes = new Map()
    for (const {line,i} of starts) {
      for (let j=i+1;j<line.indices.length;j++) {
        const id = line.indices[j]
        if (!changes.has(id)) changes.set(id,[])
        changes.get(id).push({line,i,j})
      }
    }
    for (const {line,j} of ends) {
      for (let i=0;i<j;i++) {
        for (const first of changes.get(line.indices[i]) || []) {
          if (first.line.route.ref!==line.route.ref) consider(first,{line,i,j})
        }
      }
    }
  }
  return [...best.values()].sort((a,b)=>a.score-b.score).slice(0,5)
    .map(({first,second,walkStart,walkEnd})=>({
      legs:second ? [leg(first),leg(second)] : [leg(first)],walkStart,walkEnd,walkTransfer:0
    }))
}
