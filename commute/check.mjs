import {localRoute} from './engine/localRoute.js'
import {distance} from './engine/places.js'

// Fixed public OSM test points only. The local fallback is the sole engine here.
export const cases=[
  {name:'Parami',road:/parami|ပါရမီ/iu,from:[16.853343,96.140934],to:[16.859454,96.176101]},
  {name:'Waizayandar',road:/waizayandar|ဝေဇယန္တာ/iu,from:[16.828455,96.179925],to:[16.854522,96.166068]},
  {name:'Insein',road:/insein|အင်းစိန်/iu,from:[16.827289,96.13056],to:[16.861862,96.121998]}
]
const pin=([lat,lon])=>({lat,lon})
const pos=([lon,lat])=>({lat,lon})

export function check(roads,source,now=Date.now()){
  const age=now-Date.parse(source?.dataAsOf)
  if(!(age>=-300000&&age<48*3600000&&Array.isArray(roads?.ways)&&roads.ways.length>=19000))
    throw Error('OSM data missing, incomplete or past the app freshness limit')
  const trips=cases.map(({name,road,from,to})=>{
    const route=localRoute(roads,pin(from),pin(to),'car')
    const path=route?.geometry?.coordinates
    const moving=route?.steps?.filter(s=>s.distance>0)
    if(!path?.length||!moving?.length||!(route.duration>0&&route.distance>0)||
        distance(pin(from),pos(path[0]))>25||distance(pin(to),pos(path.at(-1)))>25||
        !moving.every(step=>road.test(step.label)))
      throw Error(name+' route needs review before comparison')
    const url='https://www.google.com/maps/dir/?'+new URLSearchParams({
      api:'1',origin:from.join(','),destination:to.join(','),travelmode:'driving'
    })
    return {name,from,to,metres:Math.round(route.distance),minutes:Math.max(1,Math.round(route.duration/60)),url}
  })
  return {engine:'Nearby local road estimate',traffic:false,checkedAt:new Date(now).toISOString(),
    mapDate:source.dataAsOf,attribution:'© OpenStreetMap contributors, ODbL 1.0 · https://www.openstreetmap.org/copyright',trips}
}
