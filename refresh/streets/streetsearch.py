"""Index visible named public streets from the existing one-time OSM road extract."""
import json, math, re, unicodedata
from pathlib import Path
from collections import defaultdict, Counter
base=Path(__file__).parent
dest=base.parent.parent/'public/data'
raw=json.loads((base/'yangon-roads.json').read_text('utf8'))
source=json.loads((dest/'roads-source.json').read_text('utf8'))
reserved=set()
for file in ('yangon','yangon-search','bus-stops','myanmar-towns'):
    reserved.update(p['id'] for p in json.loads((dest/(file+'.json')).read_text('utf8'))['places'])
my='၀၁၂၃၄၅၆၇၈၉'
en='0123456789'
def number(s):
    text=unicodedata.normalize('NFKC',s.strip().casefold()).translate(str.maketrans(my,en))
    match=re.fullmatch(r'(?:\(\s*)?(\d{1,3})(?:\s*\))?\s*(?:(?:st|nd|rd|th)?\s*st(?:reet)?\.?|လမ်း)',text)
    if not match:match=re.fullmatch(r'(?:street|လမ်း)\s*\(?(\d{1,3})\)?',text)
    return match[1] if match else None
def normalize(s):
    n=number(s)
    return 'street#'+n if n else re.sub(r'[\s\-.\u200b]+','',s.casefold())
def valid_label(s):
    return s and len(s)<=100 and not re.search(r'[<>@]|://|\d{6}',s) and s.lower() not in {'null','unknown','unnamed road','unnamed','no name','street','road','-','လမ်း'}
def labels(t):
    for key in ('name:en','name','name:my','name:ဗမာ','name:mm','int_name','alt_name:en','alt_name','alt_name:my','old_name','old_name:en','loc_name'):
        for s in t.get(key,'').split(';'):
            if valid_label(s.strip()):yield s.strip()
def xy(p):
    return p['lon']*106500,p['lat']*111195
def inside(p):
    return 16.744<=p['lat']<=16.875 and 96.075<=p['lon']<=96.242
def car_direction(t):
    if any(t.get(k)=='no' for k in ('vehicle','motor_vehicle','motorcar')):return None
    value=next((t[k] for k in ('oneway:motorcar','oneway:motor_vehicle','oneway') if k in t),None)
    if value in ('yes','1','true','-1','reverse'):return 'yes'
    if value in ('no','0','false'):return 'no'
    if value is None and t.get('junction')=='roundabout':return 'yes'
    return None

parts={}
by_node=defaultdict(set)
points={}
access={'yes','designated','permissive','public','official'}
for w in raw['elements']:
    if w['type']!='way' or 'way/'+str(w['id']) in reserved:continue
    t=w['tags']
    if t.get('access','yes') not in access or any(t.get(k)=='private' for k in ['foot','vehicle','motor_vehicle','motorcar']):continue
    if t.get('service') in ('driveway','drive-through','parking_aisle') or 'barrier' in t or t.get('area')=='yes':continue
    if t['highway'] in ('steps','cycleway','path','footway'):continue
    primary=(t.get('name:en')or t.get('name')or t.get('name:my')or '').split(';')[0].strip()
    if not valid_label(primary):continue
    ns=[n for n,p in zip(w['nodes'],w['geometry']) if inside(p)]
    if len(ns)<2:continue
    w['ns']=ns
    w['label']=primary
    w['key']=normalize(primary)
    parts[w['id']]=w
    for n,p in zip(w['nodes'],w['geometry']):
        if inside(p):
            points[n]=p
            by_node[n].add(w['id'])

# Connect only same-name ways meeting at a real shared OSM node or nearby
# parallel carriageways of a mapped crossing with a matching cross street.
parent={i:i for i in parts}
def root(i):
    while parent[i]!=i:
        parent[i]=parent[parent[i]]
        i=parent[i]
    return i
def connect(i,j):
    a,b=root(i),root(j)
    if a!=b:parent[max(a,b)]=min(a,b)
neighbors=defaultdict(list)
for n,ids in by_node.items():
    keys=defaultdict(list)
    for i in ids:keys[parts[i]['key']].append(i)
    for key,sub in keys.items():
        for i in sub[1:]:connect(sub[0],i)
        for other in keys.keys()-{key}:
            neighbors[key,other].append((n,sub[0]))
for pairs in neighbors.values():
    for k,(n,i) in enumerate(pairs):
        for m,j in pairs[:k]:
            if math.dist(xy(points[n]),xy(points[m]))<=18:connect(i,j)
groups=defaultdict(list)
for i in parts:groups[root(i)].append(i)
places=[]
for ids in groups.values():
    key=parts[ids[0]]['key']
    nodes=defaultdict(list)
    weight=x=y=0
    names=Counter()
    locals=Counter()
    aliases=[]
    for i in ids:
        w=parts[i]
        ns=w['ns']
        for n in ns:nodes[n].append(i)
        for u,v in zip(ns,ns[1:]):
            a,b=xy(points[u]),xy(points[v])
            size=math.dist(a,b)
            weight+=size
            x+=(a[0]+b[0])/2*size
            y+=(a[1]+b[1])/2*size
        names[w['label']]+=1
        t=w['tags']
        loc=(t.get('name:my')or t.get('name:ဗမာ')or t.get('name:mm')or t.get('name','')).strip()
        if valid_label(loc) and re.search(r'[\u1000-\u109f]',loc):locals[loc]+=1
        aliases.extend(labels(t))
    if not weight:continue
    name=names.most_common(1)[0][0]
    local=locals.most_common(1)[0][0] if locals else None
    cross={n:sorted([j for j in by_node[n] if parts[j]['key']!=key],key=lambda j:(parts[j]['tags']['highway'] not in {'primary','secondary','tertiary','trunk'},j)) for n in nodes}
    # Always snap to an actual source node, preferring an intersection around
    # the length-weighted centre of the joined road.
    def score(n):
        dist=math.dist(xy(points[n]),(x/weight,y/weight))
        return dist+(0 if cross[n] else 25),n
    chosen=min(nodes,key=score)
    # The north side of the mapped Maha Bandula junction serves the central
    # Chinatown block of 19th Street. Do not move the pin off that OSM node.
    if 686527003 in ids:
        choices=[n for n in parts[686527003]['ns'] if any(parts[j]['label']=='Maha Bandula Road' for j in cross[n])]
        assert choices
        chosen=choices[0]
    p=points[chosen]
    row={'id':'way/'+str(min(nodes[chosen])),'category':'place','typeLabel':'Street','name':name,'lat':p['lat'],'lon':p['lon'],'zoom':16}
    # Do not infer two-way access from a missing tag, or assign a single
    # travel direction to a joined street with multiple carriageways.
    values={car_direction(parts[i]['tags']) for i in ids}
    known=values-{None}
    if len(known)==2:
        row['oneWay']='mixed'
        row['oneWayVaries']=True
    elif len(known)==1 and None not in values:
        row['oneWay']=next(iter(known))
    if known and None in values:row['oneWayPartial']=True
    if local and local!=name:row['nameLocal']=local
    if cross[chosen]:
        row['address']=parts[cross[chosen][0]]['label']+', Yangon'
    row['area']='Yangon'
    aliases=[a for a in aliases if a not in (name,local)]
    num=number(name)
    if num:
        mm=num.translate(str.maketrans(en,my))
        n=int(num)
        ordinal=num+('th' if 10<=n%100<=20 else {1:'st',2:'nd',3:'rd'}.get(n%10,'th'))
        aliases.extend((mm+' လမ်း',mm+'လမ်း','လမ်း '+mm,num+' Street',num+' St',ordinal+' Street',ordinal+' St'))
    if aliases:row['aliases']=list(dict.fromkeys(a for a in aliases if a!=name))
    assert chosen in parts[int(row['id'].split('/')[1])]['nodes']
    places.append(row)
places.sort(key=lambda p:(p['name'].casefold(),p['lat'],p['lon']))
assert len(set(p['id'] for p in places))==len(places)
assert not reserved.intersection(p['id'] for p in places)
output={k:source[k] for k in ['source','query','dataAsOf','attribution','attributionUrl','license','licenseUrl','bounds']}
output['coverage']='Named public streets in inner Yangon. Pins use a mapped node on each connected section. Numbered streets also have English and Burmese search variants.'
output['places']=places
out=dest/'yangon-streets.json'
out.write_bytes(json.dumps(output,ensure_ascii=False,separators=(',',':')).encode('utf8'))
print(len(places),out.stat().st_size,'crossings',sum('address'in p for p in places),'numbered',sum(bool(number(p['name']))for p in places))
print([p for p in places if p['name']=='19th Street'])
print(Counter(p['name'] for p in places).most_common(10))
print('Direction tags',Counter(p.get('oneWay') for p in places))
assert all(p.get('oneWayVaries',False)==(p.get('oneWay')=='mixed') for p in places)
assert next(p for p in places if p['id']=='way/686527003')['oneWay']=='mixed'

