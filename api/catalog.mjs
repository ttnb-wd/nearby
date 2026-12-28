// Public, read-only OSM indexes from this app's scheduled data branch.
const valid=/^(?:catalog|bus-stops|yangon(?:-search|-streets|-transit)?|myanmar-towns|roads(?:-source)?|mm-(?:roads|venues|other)-\d{1,2})\.json$/
export default async function handler(req,res){
  res.setHeader('Access-Control-Allow-Origin','*')
  res.setHeader('X-Content-Type-Options','nosniff')
  const fail=status=>{
    res.setHeader('Cache-Control','no-store')
    return res.status(status).json({error:'Index unavailable'})
  }
  const file=req.query?.file??'catalog.json'
  if(req.method!=='GET')return fail(405)
  if(typeof file!=='string'||!valid.test(file))return fail(400)
  try{
    const response=await fetch('https://raw.githubusercontent.com/ttnb-wd/nearby/map-data/'+file,
      {redirect:'error',signal:AbortSignal.timeout(12000)})
    if(!response.ok)return fail(502)
    const body=await response.text()
    if(!body.startsWith('{')||Buffer.byteLength(body)>4200000)return fail(502)
    res.setHeader('Cache-Control','public, max-age=0, s-maxage=300, must-revalidate')
    res.setHeader('Content-Type','application/json; charset=utf-8')
    return res.status(200).end(body)
  }catch{return fail(502)}
}
