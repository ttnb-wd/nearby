import fs from 'node:fs'
import {check} from './check.mjs'
const [dir,out]=process.argv.slice(2)
const read=file=>JSON.parse(fs.readFileSync(dir+'/'+file+'.json','utf8'))
const result=check(read('roads'),read('roads-source'))
const stamp=new Date(result.checkedAt).toLocaleString('sv-SE',{timeZone:'Asia/Yangon'})
const table=[
  '### Yangon · '+stamp+' MMT',
  'Nearby local driving estimates. No live traffic or device location.',
  '',
  '| Route | Distance | Local time | Check the same pins |','| --- | --- | --- | --- |',
  ...result.trips.map(r=>'| '+r.name+' | '+r.metres+' m | '+r.minutes+' min | [Open Google Maps]('+r.url+') |'),
  '',result.attribution+' · '+result.mapDate,
].join('\n')
console.log(table)
if(out)fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n')
if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,table+'\n')
