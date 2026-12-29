import {createHash,timingSafeEqual} from 'node:crypto'

// Only the digest belongs here. The reader's credential stays in the
// owner's private Apps Script properties. Unconfigured installations fail shut.
export const SOLO_READER_SHA256='a117ac7e3f53360d53b586a11b67659f42aa71385f47c781861de4a78a8e0f81'

export function soloConfigured(digest){
  return typeof digest==='string'&&/^[0-9a-f]{64}$/.test(digest)
}

export function soloReader(authorization,digest){
  if(!soloConfigured(digest)||typeof authorization!=='string'||!/^Bearer [0-9a-f]{64}$/.test(authorization))return false
  const actual=createHash('sha256').update(authorization.slice(7),'utf8').digest()
  return timingSafeEqual(actual,Buffer.from(digest,'hex'))
}

export function soloWindow(peak,now,lead=0){
  return Number.isSafeInteger(peak)&&Number.isSafeInteger(now)&&now>=peak-lead&&now<peak+60000
}

// One recently completed crossing, never a publicly accessible trip. Do not
// choose between multiple reports, mix windows, or include any identity tag.
export function soloReadings(rows,names,peak,now){
  if(!soloWindow(peak,now)||!Array.isArray(rows))return []
  return names.flatMap(name=>{
    const matches=rows.filter(r=>r?.road===name)
    if(matches.length!==1)return []
    const {seconds,at,tag}=matches[0]
    if(!soloWindow(peak,at,180000)||at%10000!==0||at>now||now-at>=180000||
      !Number.isInteger(seconds)||seconds<120||seconds>3600||seconds%5||
      typeof tag!=='string'||!/^[0-9a-f]{24}$/.test(tag)||rows.some(r=>r!==matches[0]&&r?.tag===tag))return []
    return [{name,minutes:Math.round(seconds/60),measuredAt:at}]
  })
}
