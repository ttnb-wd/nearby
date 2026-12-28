"""Extract named public places beyond the Yangon Overpass window from today's Geofabrik Myanmar PBF."""
from pathlib import Path
from datetime import datetime,timezone,timedelta
from collections import Counter
import json,sys,re,osmium
source=osmium.FileProcessor(sys.argv[1],osmium.osm.NODE|osmium.osm.WAY).with_locations('sparse_mem_array')
stamp=source.header.get('osmosis_replication_timestamp')
assert datetime.fromisoformat(stamp.replace('Z','+00:00'))>datetime.now(timezone.utc)-timedelta(days=3)
source=source.with_filter(osmium.filter.KeyFilter('name','name:en','name:my'))
keys=('amenity','tourism','shop','leisure','healthcare','railway','aeroway','historic','office','craft')
skip=re.compile(r'\b(closed|destroyed|abandoned|military|test|barracks|demolished|disused|army|prison|police)\b|စစ်တပ်|အကျဉ်းထောင်|ရဲစခန်း|တပ်ရင်း|ပိတ်သိမ်း|[<>@]|https?:|(?:\d[. \-]*){8,}',re.I)
labels={'clothes':'Clothing shop','fuel':'Fuel station','marketplace':'Market','station':'Railway station','aerodrome':'Airport','convenience':'Convenience store','mall':'Shopping mall','mobile_phone':'Mobile phone shop','atm':'ATM','yes':'Shop'}
def clean(x):
    return x.strip() if x and len(x)<140 and not skip.search(x) else ''
def dump(data):
    return json.dumps(data,ensure_ascii=False,separators=(',',':'))
def prepare(item):
    t=dict(item.tags)
    if t.get('access') in {'private','no','permit','restricted','military'} or 'military' in t or 'end_date' in t:return
    if any(t.get(k) not in {None,'no'} for k in ['disused','abandoned','demolished','construction','proposed','closed']):return
    kind=next((t[k] for k in keys if k in t),None)
    category='place'
    if t.get('highway')=='bus_stop' or (t.get('public_transport')=='platform' and t.get('bus')=='yes'):
        category='bus_stop'
    elif t.get('highway') in {'motorway','trunk','primary','secondary','tertiary','residential','unclassified','living_street','pedestrian'}:kind='street'
    elif kind in ('bar','pub','restaurant','hotel'):category='bar' if kind=='pub' else kind
    elif not kind or kind in {'no','private','vacant','military','police','prison','closed','defence','empty','company','government','house','disused'}:return
    if item.is_node():
        if not item.location.valid():return
        x,y=item.location.lon,item.location.lat
    else:
        pts=[(n.lon,n.lat) for n in item.nodes if n.location.valid()]
        if not pts:return
        if kind=='street': x,y=pts[len(pts)//2]
        else:
            a,b=zip(*pts)
            x,y=(min(a)+max(a))/2,(min(b)+max(b))/2
    if not 9<y<29 or not 92<x<102:return
    if kind=='street':
        if 16.744<=y<=16.875 and 96.075<=x<=96.242:return
    elif 16.744<=y<=16.965 and 96.055<=x<=96.255:return
    name=clean(t.get('name:en')) or clean(t.get('name')) or clean(t.get('name:my'))
    if not name or name.lower() in {'unknown','unnamed','unnamed road','no name','house','home'}:return
    p={'id':('node/' if item.is_node() else 'way/')+str(item.id),'lat':round(y,7),'lon':round(x,7),'name':name,'category':category}
    if category=='place':
        p['typeLabel']=labels.get(kind,kind.replace('_',' ').capitalize()[:60])
        if t.get('shop'):p['shop']=t['shop'][:40]
    local=clean(t.get('name:my')) or clean(t.get('name'))
    if local and local!=name:p['nameLocal']=local
    for key,tag in [('area','addr:city'),('address','addr:street'),('ref','ref')]:
        if clean(t.get(tag)):p[key]=t[tag].strip()
    return p

groups={'mm-roads':[],'mm-venues':[],'mm-other':[]}
for item in source:
    p=prepare(item)
    if not p:continue
    group='mm-roads' if p.get('typeLabel')=='Street' else 'mm-venues' if p['category']!='place' or p.get('shop') or p.get('typeLabel') in {'Cinema','Cafe','Pharmacy','Bank','Hospital'} else 'mm-other'
    groups[group].append(p)
meta={'source':'OpenStreetMap via Geofabrik','dataAsOf':stamp,'attribution':'© OpenStreetMap contributors','license':'ODbL 1.0'}
for key,places in groups.items():
    assert len(places)>500
    places.sort(key=lambda p:p['id'])
    print(key,len(places),Counter(p['category'] for p in places))
    parts=[[]]
    size=0
    for p in places:
        n=len(dump(p).encode('utf-8'))+1
        if size+n>3200000:parts.append([]);size=0
        size+=n
        parts[-1].append(p)
    for idx,part in enumerate(parts):
        Path('public/data/'+key+'-'+str(idx)+'.json').write_text(dump(dict(meta,places=part)),encoding='utf-8')
