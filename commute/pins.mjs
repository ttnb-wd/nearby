// Public OSM pins and approximate road lengths only. Keep device coordinates out of this flow.
export const cases=[
  {name:'Parami',label:'ပါရမီလမ်း',metres:4215,road:/parami|ပါရမီ/iu,from:[16.853343,96.140934],to:[16.859454,96.176101]},
  {name:'Waizayandar',label:'ဝေဇယန္တာလမ်း',metres:3271,road:/waizayandar|ဝေဇယန္တာ/iu,from:[16.828455,96.179925],to:[16.854522,96.166068]},
  {name:'Insein',label:'အင်းစိန်လမ်း',metres:3969,road:/insein|အင်းစိန်/iu,from:[16.827289,96.13056],to:[16.861862,96.121998]}
]

export function googleDrive({from,to}) {
  return 'https://www.google.com/maps/dir/?'+new URLSearchParams({
    api:'1',origin:from.join(','),destination:to.join(','),travelmode:'driving'
  })
}
