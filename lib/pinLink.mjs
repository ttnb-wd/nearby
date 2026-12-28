// Navigation links only contain public map pins. The device selects its
// origin inside Nearby after opening the link. Never initiate a route here.
const app='https://nearby-routing-ttndwd.vercel.app/'
const allowed=(lat,lon)=>Number.isFinite(lat)&&Math.abs(lat)<=85.05112878&&Number.isFinite(lon)&&Math.abs(lon)<=180
export function pinLinks({lat,lon}){
  if(!allowed(lat,lon))return {}
  const target=lat.toFixed(6)+','+lon.toFixed(6)
  return {mapUrl:app+'#pin='+target,directionsUrl:app+'#drive='+target}
}

export function parsePin(hash){
  if(typeof hash!=='string'||hash.length>55)return null
  const match=/^#(pin|drive)=(-?\d{1,2}(?:\.\d{1,7})?),(-?\d{1,3}(?:\.\d{1,7})?)$/.exec(hash)
  if(!match)return null
  const lat=Number(match[2]),lon=Number(match[3])
  if(!allowed(lat,lon))return null
  return {route:match[1]==='drive',place:{lat,lon,id:'pin/'+lat+'/'+lon,source:'pin',category:'place',
    typeLabel:'Shared pin',name:lat+', '+lon}}
}

// Some OSM platform names include old, free-text lists of route numbers.
// Keep the name and derive services from the directed route relations.
export function platformName(name){
  if(typeof name!=='string')return ''
  return name.replace(/\.?\s+(?:(?:bus\s+)?(?:stand|stop)\s+)?(?:for\s+)?#\d[\d,\s]*$/i,'').trim()||name
}
