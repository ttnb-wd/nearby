// Asia/Yangon has a fixed UTC+06:30 offset. Production and clients use the
// same weekday labels and never group readings across morning/evening runs.
export function peakAt(now,lead=8) {
  const local=new Date(now+390*60000)
  if(!(local.getUTCDay()>=1&&local.getUTCDay()<=5))return null
  const midnight=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate())-390*60000
  for(const minute of [510,994]){
    const peak=midnight+minute*60000
    if(now>=peak-lead*60000&&now<peak+5*60000)return peak
  }
  return null
}

// Individual consent is also required. Publishing app code alone must not
// switch on collection until the project owner opts into the programme.
export const acceptingDrives=false
