const roads=['Parami','Waizayandar','Insein']
const maxAge=8*60_000
const freshAge=3*60_000

function median(sorted){
  const mid=Math.floor(sorted.length/2)
  return (sorted[mid].seconds+sorted[sorted.length-1-mid].seconds)/2
}

function estimate(name,samples,now){
  const unavailable={name,minutes:null,measuredAt:null}
  const latest=new Map()
  for(const sample of samples){
    if(sample?.road!==name)continue
    const {tag,at,seconds}=sample
    if(typeof tag!=='string'||!tag.trim()||!Number.isSafeInteger(at)||at<=0||
      at>now||now-at>=maxAge||!Number.isInteger(seconds)||seconds<120||seconds>3600||seconds%5!==0)continue
    const id=tag.trim()
    const prior=latest.get(id)
    if(!prior||at>prior.at)latest.set(id,{seconds,at})
    // A conflicting replay at the same instant is ambiguous, regardless of order.
    else if(at===prior.at&&seconds!==prior.seconds)prior.conflict=true
  }
  const valid=[...latest.values()].filter(s=>!s.conflict)
  if(valid.length<3)return unavailable
  const recent=valid.filter(s=>now-s.at<freshAge)
  if(!recent.length)return unavailable
  // A full recent cohort supersedes older speeds, even if it now disagrees.
  const group=recent.length>=3?recent:valid
  group.sort((a,b)=>a.seconds-b.seconds)
  const center=median(group)
  // Require consensus around the median. Reject split traffic regimes and
  // never let a lone recent outlier renew the timestamp of an older group.
  const accepted=group.filter(s=>Math.abs(s.seconds-center)<=center*0.20)
  if(accepted.length<3||accepted.length*3<group.length*2)return unavailable
  const seconds=median(accepted)
  if(accepted.at(-1).seconds-accepted[0].seconds>seconds*0.30)return unavailable
  const measuredAt=accepted.reduce((at,s)=>Math.max(at,s.at),0)
  if(now-measuredAt>=freshAge)return unavailable
  return {name,minutes:Math.round(seconds/60),measuredAt}
}

// No history or participant identifiers leave the calculation.
export function corridorReport(samples,now){
  const rows=Array.isArray(samples)&&Number.isSafeInteger(now)&&now>0?samples:[]
  return roads.map(name=>estimate(name,rows,now))
}
