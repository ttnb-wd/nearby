// Google serves the interactive map directly. This is a public Google Maps
// directions embed, separate from the authenticated Embed API. Never fetch,
// store, inspect or rewrite the returned document.
function endpoint(value){
  if(typeof value==='string'){
    const address=value.trim()
    if(!address||address.length>160||/[\x00-\x1f\x7f-\x9f<>]|\/\/|www\.|(?:https?|data|javascript|file|ftp):/i.test(address))return ''
    return address
  }
  if(!Array.isArray(value)||value.length!==2||!value.every(Number.isFinite)||
    Math.abs(value[0])>90||Math.abs(value[1])>180)return ''
  return value.join(',')
}

// Google's default directions view can cut both pins off a narrow phone.
// Leave space around the pins for the road, labels and route alternatives.
function fit(from,to){
  const y=lat=>Math.asinh(Math.tan(Math.max(-85,Math.min(85,lat))*Math.PI/180))/(2*Math.PI)
  const dx=Math.abs(from[1]-to[1])/360
  const dy=Math.abs(y(from[0])-y(to[0]))
  const scale=Math.min(214/(256*Math.min(dx,1-dx)),146/(256*dy))
  return Math.max(1,Math.min(17,Math.floor(Math.log2(scale))))
}

export function directionsFrame(from,to){
  const start=endpoint(from),end=endpoint(to)
  if(!start||!end||start===end)return ''
  const url=new URL('https://www.google.com/maps')
  url.searchParams.set('saddr',start)
  url.searchParams.set('daddr',end)
  url.searchParams.set('dirflg','d')
  url.searchParams.set('hl','en-GB')
  if(Array.isArray(from)&&Array.isArray(to))url.searchParams.set('z',String(fit(from,to)))
  url.searchParams.set('output','embed')
  return url.href
}
