// Each explicit submit uses the same two endpoints for the map and estimate.
import {suggestSpelling} from './spelling.js'
import {directionsFrame} from './directions-frame.js'
const endpoint = 'https://nearby-routing-ttndwd.vercel.app/api/time'
const lifetime = 180000
const byId = id => document.getElementById(id)
const from = byId('from'), to = byId('to')
const gps = byId('gps'), manual = byId('manual'), notice = byId('origin-notice')
const gpsNotice = notice.textContent
const submit = byId('submit'), state = byId('status'), results = byId('results')
const routes = byId('routes'), checked = byId('checked')
const routeMap = byId('route-map'), viewport = byId('map-viewport'), resize = byId('resize-map')
const time = new Intl.DateTimeFormat('en-GB', {
  timeZone:'Asia/Yangon', hour:'2-digit', minute:'2-digit', second:'2-digit'
})
const messages = {
  Invalid:'စမှတ်နဲ့ ဆုံးမှတ်ကို ပြန်စစ်ပါ။ မြို့အမည်ပါ ထည့်ပေးပါ။',
  Location:'နေရာ သို့မဟုတ် ကားလမ်းကို အတည်မပြုနိုင်ပါ။ နေရာနဲ့ မြို့အမည်ကို အင်္ဂလိပ်လို ရိုက်ပါ သို့မဟုတ် လတ္တီတွဒ်၊ လောင်ဂျီတွဒ် ထည့်ပါ။',
  NoTraffic:'ဒီခရီးအတွက် ယာဉ်ကြောပါဝင်တဲ့ ကြာချိန် မရသေးပါ။',
  Unavailable:'ခရီးချိန် မရသေးပါ။ အင်တာနက် စစ်ပြီး ပြန်စမ်းပါ။',
  Busy:'တောင်းဆိုမှု များနေပါတယ်။ ခဏကြာမှ ပြန်စမ်းပါ။',
  GPS:'လက်ရှိတည်နေရာ အတိအကျ မရပါ။ GPS ခွင့်ပြုပါ သို့မဟုတ် Type address နဲ့ စမှတ် ရိုက်ထည့်ပါ။',
  Expired:'ခန့်မှန်းချိန် သက်တမ်းကုန်ပါပြီ။ လက်ရှိအချိန်အတွက် ပြန်ရှာပါ။'
}
let active, expiry

function enlargeMap(enlarged) {
  routeMap.classList.toggle('enlarged',enlarged)
  resize.setAttribute('aria-expanded',String(enlarged))
  resize.textContent=enlarged?'Shrink map':'Enlarge map'
}
resize.addEventListener('click',()=>{
  enlargeMap(!routeMap.classList.contains('enlarged'))
  routeMap.scrollIntoView({block:'start'})
})
function showMap(start,end) {
  const url=directionsFrame(start,end)
  if(!url)return
  const frame=document.createElement('iframe')
  frame.title='Google Maps driving route'
  frame.allowFullscreen=true
  frame.referrerPolicy='no-referrer'
  frame.src=url
  viewport.replaceChildren(frame)
  routeMap.hidden=false
  state.scrollIntoView({block:'start'})
}

function clear(keepMap=false) {
  active?.abort()
  active = undefined
  clearTimeout(expiry)
  if(keepMap!==true){
    viewport.replaceChildren()
    routeMap.hidden=true
    enlargeMap(false)
  }
  routes.replaceChildren()
  results.hidden = true
  checked.textContent = ''
  checked.removeAttribute('datetime')
  submit.disabled = false
  submit.querySelector('span').textContent = 'Check drive time'
  state.textContent = ''
  state.className = ''
}
function error(code) {
  clear(!routeMap.hidden&&!document.hidden&&['Busy','NoTraffic','Unavailable','Expired'].includes(code))
  state.className = 'error'
  state.textContent = Object.hasOwn(messages,code) ? messages[code] : messages.Unavailable
  state.scrollIntoView({block:'nearest'})
}
function spelling(input){
  const button=byId(input.id+'-spelling')
  const replacement=input.disabled?'':suggestSpelling(input.value)
  button.hidden=!replacement
  button.textContent=replacement?'Use  ·  '+replacement:''
}
function changeOrigin(useGPS) {
  clear()
  gps.setAttribute('aria-pressed',String(useGPS))
  manual.setAttribute('aria-pressed',String(!useGPS))
  from.hidden = from.disabled = useGPS
  spelling(from)
  notice.textContent = useGPS ? gpsNotice : 'ရိုက်ထည့်ထားတဲ့ စမှတ်ကို သုံးပါမယ်။ GPS မလိုပါ။'
  if (!useGPS) from.focus()
}

function parsePlace(text) {
  const value = text.trim()
  if (!value || value.length > 160) return null
  const numeric = value.replace(/[၀-၉]/g,n=>String(n.charCodeAt(0)-0x1040)).replace('၊',',')
  if (!/^[0-9.,+\s-]+$/.test(numeric)) return value
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)\s*,\s*[+-]?(?:\d+\.?\d*|\.\d+)$/.test(numeric)) return null
  const [lat,lon] = numeric.split(',').map(Number)
  return Math.abs(lat)<=90 && Math.abs(lon)<=180 ? [lat,lon] : null
}

// A single request can be too coarse indoors. Release the short GPS watch
// immediately when the first recent reading within 50 metres arrives.
function locationNow(signal) {
  return new Promise((resolve,reject)=>{
    let watch
    const requested = Date.now()
    const timer = setTimeout(()=>finish(),15000)
    function cancel(){finish()}
    function finish(pin) {
      clearTimeout(timer)
      signal.removeEventListener('abort',cancel)
      if (watch!=null) navigator.geolocation.clearWatch(watch)
      if (pin) resolve(pin)
      else reject(Error('GPS'))
    }
    signal.addEventListener('abort',cancel,{once:true})
    try {
      watch = navigator.geolocation.watchPosition(position=>{
        const {accuracy,latitude,longitude} = position.coords
        const age = Date.now()-position.timestamp
        if (position.timestamp>=requested-1000 && age>=-1000 && age<8000 &&
          accuracy>0 && accuracy<=50 && Math.abs(latitude)<=90 && Math.abs(longitude)<=180)
          finish([latitude,longitude])
      },cancel,{enableHighAccuracy:true,maximumAge:0,timeout:14000})
    } catch { finish() }
  })
}
function add(parent, tag, text, className) {
  const element = document.createElement(tag)
  if (text) element.textContent = text
  if (className) element.className = className
  parent.append(element)
  return element
}
function routeCard(route) {
  if (!route || !Number.isFinite(route.seconds) || route.seconds<=0 ||
    !Number.isFinite(route.metres) || route.metres<=0 ||
    ![route.from,route.to].every(v=>typeof v==='string'&&v.trim()) ||
    typeof route.via!=='string' || typeof route.copyrights!=='string' ||
    !Array.isArray(route.warnings) || !route.warnings.every(w=>typeof w==='string')) throw Error('Unavailable')
  const article = document.createElement('article')
  const metrics = add(article,'div',null,'metrics')
  const minutes = Math.max(1,Math.round(route.seconds/60))
  add(metrics,'h2',minutes+' min')
  add(metrics,'span',route.metres<1000?Math.round(route.metres)+' m':(route.metres/1000).toFixed(1)+' km','length')
  if (route.via) add(article,'h3','Via '+route.via)
  const places = add(article,'div',null,'places')
  for (const [label,value] of [['From',route.from],['To',route.to]]) {
    const row = add(places,'p')
    add(row,'strong',label)
    add(row,'span',value).dir = 'auto'
  }
  for (const warning of route.warnings) add(article,'p',warning,'warning')
  if (route.copyrights) add(article,'p',route.copyrights,'credit')
  return article
}
function display(data) {
  if (!Array.isArray(data.routes)||!data.routes.length||!Number.isSafeInteger(data.checkedAt)) throw Error('Unavailable')
  const age = Date.now()-data.checkedAt
  if (age < -10000 || age >= lifetime) throw Error('Expired')
  routes.replaceChildren(...data.routes.map(routeCard))
  checked.dateTime = new Date(data.checkedAt).toISOString()
  checked.textContent = 'Checked '+time.format(data.checkedAt)+' MMT'
  state.textContent = ''
  results.hidden = false
  expiry = setTimeout(()=>error('Expired'),lifetime-Math.max(0,age))
  if(!document.fullscreenElement&&!routeMap.contains(document.activeElement)){
    results.focus({preventScroll:true})
    const first=routeMap.hidden?results:routeMap
    first.scrollIntoView({block:'start'})
  }
}

async function check(event) {
  event.preventDefault()
  if (active || document.hidden) return
  clear()
  const start = from.disabled ? null : parsePlace(from.value)
  const end = parsePlace(to.value)
  if (!end || (!from.disabled&&!start) || (start&&String(start)===String(end))) {
    error('Invalid')
    ;(!from.disabled&&!start?from:to).focus()
    return
  }
  document.activeElement?.blur()
  const job = new AbortController()
  active = job
  submit.disabled = true
  submit.querySelector('span').textContent = 'Checking…'
  let deadline
  try {
    if (!start) state.textContent = 'GPS တည်နေရာ ရှာနေပါတယ်…'
    const origin = start || await locationNow(job.signal)
    if (job!==active || document.hidden) return
    state.textContent = 'ယာဉ်ကြောအခြေအနေနဲ့ ခရီးချိန် တွက်နေပါတယ်…'
    showMap(origin,end)
    deadline = setTimeout(()=>job.abort(),18000)
    const response = await fetch(endpoint,{
      method:'POST',headers:{'Content-Type':'application/json'},
      cache:'no-store',redirect:'error',credentials:'omit',referrerPolicy:'strict-origin',
      signal:job.signal,body:JSON.stringify({from:origin,to:end})
    })
    const data = await response.json()
    if (job!==active || document.hidden) return
    if (!response.ok || data?.code) return error(data?.code)
    display(data)
  } catch (reason) {
    if (active===job) error(reason.message)
  } finally {
    clearTimeout(deadline)
    if (active===job) {
      active = undefined
      submit.disabled = false
      submit.querySelector('span').textContent = 'Check again'
    }
  }
}

gps.addEventListener('click',()=>changeOrigin(true))
manual.addEventListener('click',()=>changeOrigin(false))
for(const input of [from,to]){
  input.addEventListener('input',()=>{clear();spelling(input)})
  byId(input.id+'-spelling').addEventListener('click',()=>{
    const text=suggestSpelling(input.value)
    if(!text||input.disabled)return
    clear()
    input.value=text
    spelling(input)
    if(input===from&&!to.value)to.focus()
    else submit.focus({preventScroll:true})
  })
}
const form = document.querySelector('form')
form.addEventListener('submit',check)
document.addEventListener('visibilitychange',()=>{if(document.hidden)clear()})
window.addEventListener('pagehide',()=>{form.reset();changeOrigin(true);spelling(to)})
byId('back').addEventListener('click',event=>{
  clear()
  if (document.referrer && new URL(document.referrer).origin===location.origin && history.length>1) {
    event.preventDefault()
    history.back()
  }
})
submit.disabled = false
