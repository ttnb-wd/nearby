import { distance, point } from './places.js'
import { routeSteps } from './routeSteps.js'

const cache = new WeakMap()
const valid = p => Number.isFinite(p?.lat) && Math.abs(p.lat)<=90 && Number.isFinite(p?.lon) && Math.abs(p.lon)<=180
const radians = Math.PI/180
const key = (lat,lon) => lat + ',' + lon

function build(roads) {
  const nodes = new Map(), edges = []
  for (const way of roads.ways ?? roads) {
    if (!Array.isArray(way)) continue
    const [,,flags,coords] = way
    if (!flags || !Array.isArray(coords)) continue
    let a
    for (let i=0; i+1<coords.length; i+=2) {
      const id = key(coords[i],coords[i+1])
      let b = nodes.get(id)
      if (!b) {
        b = {lat:coords[i]/1e6,lon:coords[i+1]/1e6,links:[]}
        if (!valid(b)) { a=null; continue }
        nodes.set(id,b)
      }
      if (a && a!==b) {
        const edge = {a,b,way,flags,length:distance(a,b)}
        a.links.push(edge)
        b.links.push(edge)
        edges.push(edge)
      }
      a = b
    }
  }
  // Match restrictions by the full chain of traversed vertices, including via ways.
  let serial = 0
  for (const row of roads.restrictions ?? []) {
    const path = []
    for (let i=0; i+1<row.length; i+=2) path.push(nodes.get(key(row[i],row[i+1])))
    if (path.length<3 || path.some(p=>!p)) continue
    const [from, via] = path
    via.starts ??= new Map()
    if (!via.starts.has(from)) via.starts.set(from,[])
    let rule
    for (let i=path.length-1; i>=2; i--) {
      rule = {id:++serial, next:path[i], more:rule, only:row.at(-1)==='only'}
    }
    via.starts.get(from).push(rule)
  }
  cache.set(roads,edges)
  return edges
}

// Project onto a permitted edge in a local east/north plane. Never add a
// straight line through buildings to account for the gap to a venue or GPS fix.
function snap(edges, p, mask) {
  const k = Math.cos(p.lat*radians)
  let best = ((mask===3 ? 100 : 75)/111195)**2, result = null
  const reach = Math.sqrt(best)
  const south = p.lat-reach, north = p.lat+reach
  for (const edge of edges) {
    if (!(edge.flags & mask)) continue
    const {a,b} = edge
    if ((a.lat<south && b.lat<south) || (a.lat>north && b.lat>north)) continue
    const dx = (b.lon-a.lon)*k, dy = b.lat-a.lat
    const x = (p.lon-a.lon)*k, y = p.lat-a.lat
    const t = Math.min(1,Math.max(0,(x*dx+y*dy)/(dx*dx+dy*dy)))
    const d = (x-t*dx)**2 + (y-t*dy)**2
    if (d>=best) continue
    best = d
    result = t===0 ? a : t===1 ? b : {edge,t,links:[edge],lon:a.lon+t*(b.lon-a.lon),lat:a.lat+t*dy}
  }
  return result
}

function push(heap, item) {
  let i = heap.length
  while (i && heap[(i-1)>>1].score>item.score) {
    heap[i] = heap[(i-1)>>1]
    i = (i-1)>>1
  }
  heap[i] = item
}

function pop(heap) {
  const first = heap[0], last = heap.pop()
  if (!heap.length) return first
  let i = 0
  while (2*i+1 < heap.length) {
    let j = 2*i+1
    if (heap[j+1]?.score < heap[j].score) j++
    if (heap[j].score >= last.score) break
    heap[i] = heap[j]
    i = j
  }
  heap[i] = last
  return first
}

function search(start, end, car) {
  const heap = [{node:start,cost:0,rules:[],key:start}], seen = new Set()
  while (heap.length) {
    const prev = pop(heap)
    const {node,rules} = prev
    if (seen.has(prev.key)) continue
    seen.add(prev.key)
    if (node===end) return prev
    for (const edge of node.links) {
      // Do not bypass a restricted turn by reversing on the next road.
      if (car && prev.edge===edge && !rules.some(r=>r.only && !r.more)) continue
      const {a,b,flags} = edge
      const t = node===a ? 0 : node===b ? 1 : node.t
      for (const forward of [true,false]) {
        if (!(flags & (car ? 1 : 4) << (forward ? 0 : 1))) continue
        if (forward ? t===1 : t===0) continue
        const from = forward ? a : b, to = forward ? b : a
        const target = edge===end.edge && (forward ? t<end.t : t>end.t) ? end : to
        const active = []
        if (car) {
          if (rules.some(r=>r.only ? r.next!==to : r.next===to && !r.more)) continue
          for (const r of rules) if (r.next===to && r.more) active.push(r.more)
          if (to.starts?.has(from)) active.push(...to.starts.get(from))
        }
        // A different approach to the same junction can allow different exits.
        const id = active.length ? active.map(r=>r.id).join(',') : target
        if (seen.has(id)) continue
        const length = node.edge || target.edge ? distance(node,target) : edge.length
        const cost = prev.cost+length
        push(heap,{node:target,prev,edge,length,cost,score:cost+distance(target,end),rules:active,key:id})
      }
    }
  }
  return null
}

function bearing(a,b) {
  const east = (b.lon-a.lon)*Math.cos((a.lat+b.lat)*radians/2)
  return (Math.atan2(east,b.lat-a.lat)/radians + 360)%360
}

function modifier(delta) {
  const angle = Math.abs(delta), side = delta<0 ? 'left' : 'right'
  if (angle<20) return 'straight'
  if (angle>=160) return 'uturn'
  return (angle<55 ? 'slight ' : angle>130 ? 'sharp ' : '') + side
}

function describe(last, car) {
  const path = [], steps = []
  for (let cursor=last; cursor.prev; cursor=cursor.prev) path.push(cursor)
  path.reverse()
  let duration=0, previousBearing
  for (const {prev,edge,node,length} of path) {
    const [name,roadClass] = edge.way
    const heading = bearing(prev.node,node)
    const delta = (heading-previousBearing+540)%360-180
    const changed = prev.edge && prev.edge.way[0]!==name
    if (!prev.edge || changed || (prev.node.links.length>2 && Math.abs(delta)>=25) || Math.abs(delta)>=65) {
      const type = !prev.edge ? 'depart' : changed ? 'turn' : 'continue'
      steps.push({name,distance:0,maneuver:{type,location:point(prev.node),bearing_after:heading,modifier:modifier(delta)}})
    }
    steps.at(-1).distance += length
    previousBearing = heading
    const kmh = car ? (['service','living_street','track'].includes(roadClass) ? 12 : 24) : roadClass==='steps' ? 2.5 : 4.5
    duration += length*3.6/kmh
  }
  steps.push({name:last.edge.way[0],distance:0,maneuver:{type:'arrive',location:point(last.node)}})
  const coordinates = path.map(p=>point(p.prev.node))
  coordinates.push(point(last.node))
  return {geometry:{type:'LineString',coordinates},distance:last.cost,duration,steps:routeSteps({legs:[{steps}]})}
}

export function localRoute(roads, start, end, mode) {
  if (!Array.isArray(roads?.ways ?? roads) || !valid(start) || !valid(end) || !['car','foot'].includes(mode)) return null
  const edges = cache.get(roads) ?? build(roads)
  const car = mode==='car', mask = car ? 3 : 12
  const a = snap(edges,start,mask), b = snap(edges,end,mask)
  if (!a || !b || distance(a,b)<1) return null
  const route = search(a,b,car)
  return route ? describe(route,car) : null
}
