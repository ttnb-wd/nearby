// The daily index is independent of the UI release. Only use a deployment
// copy while it is still current and never replace a newer source with an older one.
const api='https://nearby-routing-ttndwd.vercel.app/api/catalog'
const production=()=>['https://ttnb-wd.github.io','https://nearby-routing-ttndwd.vercel.app'].includes(globalThis.location?.origin)
const allowed=/^(?:bus-stops|yangon(?:-search|-streets|-transit)?|myanmar-towns|mm-junctions|roads(?:-source)?|mm-(?:roads|venues|other)-\d{1,2})\.json$/
export function chooseCatalog(local,remote,now=Date.now()) {
  const files={}
  for (const [catalog,via] of [[local,'build'],[remote,'daily']]) {
    if(catalog?.version!==1)continue
    for(const [name,item] of Object.entries(catalog.files||{})) {
      if(!allowed.test(name)||!Number.isSafeInteger(item?.count)||item.count<1||item.bytes>4200000)continue
      const time=Date.parse(item.dataAsOf)
      if(!Number.isFinite(time)||time>now+300000||now-time>(name.startsWith('mm-')?72:48)*3600000)continue
      if(!files[name]||Date.parse(files[name].dataAsOf)<time||
          (files[name].dataAsOf===item.dataAsOf&&files[name].count!==item.count))files[name]={...item,via}
    }
  }
  if(remote?.version===1&&remote.files?.['mm-venues-0.json']){
    for(const name of Object.keys(files))if(/^mm-(?:venues|other|roads)-/.test(name)&&!remote.files[name]&&
      Date.parse(remote.files['mm-venues-0.json'].dataAsOf)>=Date.parse(files[name].dataAsOf))delete files[name]
  }
  return files
}

export async function getCatalog(signal) {
  const read=async url=>{
    const response=await fetch(url,{signal,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'})
    if(!response.ok)throw Error('Catalog unavailable')
    return response.json()
  }
  const local=await read('./data/catalog.json').catch(()=>null)
  const load=async()=>{
    if(!production())return {files:chooseCatalog(local),online:true}
    const timeout=new AbortController()
    const cancel=()=>timeout.abort()
    if(signal.aborted)return null
    signal.addEventListener('abort',cancel,{once:true})
    const timer=setTimeout(cancel,17000)
    try{
      const r=await fetch(api,{credentials:'omit',signal:timeout.signal,cache:'no-store',referrerPolicy:'no-referrer'})
      const current=r.ok?await r.json():null
      return {files:chooseCatalog(local,current),online:current?.version===1}
    }catch{return {files:chooseCatalog(local),online:false}}
    finally{clearTimeout(timer);signal.removeEventListener('abort',cancel)}
  }
  return {files:chooseCatalog(local),check:load}
}

let active
export function installCatalog(files){active=files}
export function dataUrl(file,files=active) {
  const row=files?.[file]
  if(!allowed.test(file) || (files&&!row))return null
  if(row&&Date.now()-Date.parse(row.dataAsOf)>(file.startsWith('mm-')?72:48)*3600000)return null
  return row?.via==='daily'?api+'?file='+file+'&v='+encodeURIComponent(row.dataAsOf):'./data/'+file
}
export async function readIndex(file,files,signal){
  const url=dataUrl(file,files)
  if(!url)throw Error('Index expired')
  const res=await fetch(url,{signal,cache:'no-cache',credentials:'omit',referrerPolicy:'no-referrer'})
  if(!res.ok)throw Error('Index unavailable')
  const data=await res.json()
  if(!Array.isArray(data?.places)||!(Date.parse(data.dataAsOf)>=Date.parse(files[file].dataAsOf)))throw Error('Index out of date')
  return data
}
