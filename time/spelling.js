// Optional typing help. Only translate whole address parts. The traveller
// chooses the text, and the directions service resolves the actual endpoints.
const cities = new Map(Object.entries({
  ရန်ကုန်:'Yangon', မန္တလေး:'Mandalay', နေပြည်တော်:'Naypyidaw', ပဲခူး:'Bago',
  တောင်ကြီး:'Taunggyi', မော်လမြိုင်:'Mawlamyine', ပုဂံ:'Bagan', ပုသိမ်:'Pathein',
  မြန်မာ:'Myanmar', မြန်မာနိုင်ငံ:'Myanmar'
}))
const words = new Map(Object.entries({
  ဆူးလေ:'Sule Pagoda', ဆူးလေဘုရား:'Sule Pagoda', ရွှေတိဂုံ:'Shwedagon Pagoda',
  ရွှေတိဂုံဘုရား:'Shwedagon Pagoda', ရွှေတိဂုံစေတီ:'Shwedagon Pagoda',
  ရန်ကုန်အပြည်ပြည်ဆိုင်ရာလေဆိပ်:'Yangon International Airport',
  ရန်ကုန်လေဆိပ်:'Yangon International Airport', မင်္ဂလာဒုံလေဆိပ်:'Yangon International Airport',
  မန္တလေးလေဆိပ်:'Mandalay International Airport', ရန်ကုန်ဘူတာကြီး:'Yangon Central Railway Station',
  ရန်ကုန်တက္ကသိုလ်:'University of Yangon', ရန်ကုန်ဆေးရုံကြီး:'Yangon General Hospital',
  ဗိုလ်ချုပ်ဈေး:'Bogyoke Aung San Market', ဗိုလ်ချုပ်စျေး:'Bogyoke Aung San Market',
  ပါရမီလမ်း:'Parami Road', ပြည်လမ်း:'Pyay Road', ကမ္ဘာအေးဘုရားလမ်း:'Kabar Aye Pagoda Road',
  ကမ်းနားလမ်း:'Strand Road', ဗိုလ်ချုပ်အောင်ဆန်းလမ်း:'Bogyoke Aung San Road',
  ဆူးလေဘုရားလမ်း:'Sule Pagoda Road', အင်းစိန်လမ်း:'Insein Road',
  လှည်းတန်း:'Hledan', စမ်းချောင်း:'Sanchaung', လမ်းမတော်:'Lanmadaw', လသာ:'Latha',
  ကျောက်တံတား:'Kyauktada', ပန်းဘဲတန်း:'Pabedan', မရမ်းကုန်း:'Mayangone', တာမွေ:'Tamwe',
  ကမာရွတ်:'Kamayut', ဗဟန်း:'Bahan', အင်းစိန်:'Insein', လှိုင်:'Hlaing', သင်္ဃန်းကျွန်း:'Thingangyun'
}))

function part(text){
  const compact=text.replace(/[\s\u200b]/gu,'')
  const street=compact.match(/^([1-9]\d{0,2})(?:ခုမြောက်|မြောက်)?လမ်း$/u)
  if(street){
    const n=Number(street[1])
    const suffix=n%100>=11&&n%100<=13?'th':({1:'st',2:'nd',3:'rd'})[n%10]||'th'
    return n+suffix+' Street'
  }
  return cities.get(compact.replace(/မြို့$/u,'')) || words.get(compact.replace(/မြို့နယ်$/u,'')) || text
}

export function suggestSpelling(raw){
  if(!/[\u1000-\u1021]/u.test(raw))return ''
  const terms=raw.trim().replace(/[၀-၉]/g,c=>String(c.charCodeAt(0)-0x1040))
    .split(/[,၊]/u).map(s=>s.trim()).filter(Boolean)
  const result=terms.map(part)
  if(!result.some((s,i)=>s!==terms[i]))return ''
  const text=result.join(', ')
  return text.length<=160?text:''
}
