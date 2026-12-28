import json,gzip,datetime
from pathlib import Path
from collections import Counter
base=Path('refresh/streets')
export=base/'yangon-roads.json'
data=json.loads(export.read_text('utf-8'))
assert 'remark' not in data
elements=data['elements']
nodes={n['id']:n['tags'] for n in elements if n['type']=='node'}
ways={w['id']:w for w in elements if w['type']=='way'}
rels=[r for r in elements if r['type']=='relation']
allow={'yes','designated','permissive','official','public'}
def permits(t,keys,default):
 for k in keys:
  if k in t: return t[k] in allow
 return default
driver=['motorcar','motor_vehicle','vehicle','access']
walker=['foot','access']
def nodeflags(t):
 b=t.get('barrier')
 default=b in (None,'no','toll_booth','entrance','cattle_grid')
 car=permits(t,driver,default)
 foot=permits(t,walker,default or b in ('bollard','block','cycle_barrier','stile','kissing_gate'))
 return (3 if car else 0)|(12 if foot else 0)
blocked={n:nodeflags(t) for n,t in nodes.items()}
def flags(t):
 h=t['highway']
 if t.get('area')=='yes' or t.get('ford','no')!='no' or 'barrier'in t or t.get('service')=='drive-through':return 0
 car=h not in ('footway','steps','pedestrian','path','cycleway','track','bridleway','corridor','road')
 foot=h not in ('motorway','motorway_link','trunk','trunk_link','cycleway','road') and t.get('motorroad')!='yes'
 car=permits(t,driver,car) and (car or permits(t,driver[:-1],False))
 foot=permits(t,walker,foot) and (foot or permits(t,walker[:-1],False))
 default='yes' if t.get('junction')=='roundabout' or h=='motorway' else 'no'
 mode=t.get('oneway:motorcar',t.get('oneway:motor_vehicle',t.get('oneway',default)))
 def ow(tag):return {'yes':1,'1':1,'true':1,'-1':2,'reverse':2,'no':3,'false':3,'0':3}.get(tag,0)
 return (ow(mode) if car else 0)|((ow(t.get('oneway:foot','no'))<<2) if foot else 0)
def point(p):return (round(p['lat']*1000000),round(p['lon']*1000000))
def inside(pt):return 16744000<=pt[0]<=16875000 and 96075000<=pt[1]<=96242000
coord={}
edges=set()
rows=[]
for wid,w in ways.items():
 t=w['tags'];f=flags(t)
 if not f:continue
 name=t.get('name:en') or t.get('name') or t.get('ref') or ''
 h=t['highway']
 ns=w['nodes']
 pts=[point(p) for p in w['geometry']]
 coord.update(zip(ns,pts))
 prev=None
 for u,v,a,b in zip(ns,ns[1:],pts,pts[1:]):
  m=f&blocked.get(u,15)&blocked.get(v,15)
  if not m or not inside(a) or not inside(b) or a==b:
   prev=None;continue
  if m&1:edges.add((wid,u,v))
  if m&2:edges.add((wid,v,u))
  if m!=prev:
   rows.append([name,h,m,[*a,*b]])
  else:
   rows[-1][3].extend(b)
  prev=m
def restriction(r):
 members=r['members']
 tag=r['tags'].get('restriction','')
 if not tag.startswith(('no_','only_')):return
 def one(role):
  a=[m['ref'] for m in members if m['role']==role and m['type']=='way']
  return a[0] if len(a)==1 else None
 src,dst=one('from'),one('to')
 via=[m for m in members if m['role']=='via']
 if not via or src not in ways or dst not in ways:return
 if len(via)==1 and via[0]['type']=='node':
  mid=[via[0]['ref']]
 else:
  if not all(m['type']=='way' and m['ref'] in ways for m in via):return
  chain=[src]+[m['ref'] for m in via]+[dst]
  joins=[]
  for x,y in zip(chain,chain[1:]):
   j=set(ways[x]['nodes'])&set(ways[y]['nodes'])
   if len(j)!=1:return
   joins.append(next(iter(j)))
  mid=[joins[0]]
  for a,b,wid in zip(joins,joins[1:],chain[1:]):
   ns=ways[wid]['nodes']
   if a==b:return
   i,j=ns.index(a),ns.index(b)
   jump=1 if j>i else -1
   segment=[ns[k] for k in range(i,j,jump)]+[b]
   if not all((wid,u,v) in edges for u,v in zip(segment,segment[1:])):return
   mid.extend(segment[1:])
 def adjacent(wid,n,into):
  ns=ways[wid]['nodes']
  return {x for i,y in enumerate(ns) if y==n for j in (i-1,i+1) if 0<=j<len(ns) for x in [ns[j]] if (wid,*((x,n) if into else (n,x))) in edges}
 incoming=adjacent(src,mid[0],True)
 outgoing=adjacent(dst,mid[-1],False)
 for before in incoming:
  for after in outgoing:
   if src==dst and tag.endswith('u_turn'):
    if before!=after:continue
   elif len(incoming)>1 or len(outgoing)>1:continue
   yield (*[c for n in [before,*mid,after] for c in coord[n]],tag.split('_')[0])
rules=set()
encoded=0
for r in rels:
 rr=list(restriction(r))
 if rr:
  rules.update(rr)
  encoded+=1
out={'ways':rows,'restrictions':sorted(rules,key=lambda r:(len(r),r))}
payload=json.dumps(out,ensure_ascii=False,separators=(',',':')).encode('utf-8')
stats={'ways':len(rows),'segments':sum(len(row[3])//2-1 for row in rows),'turnRules':len(rules),'includedOsmRestrictions':encoded,'sourceOsmRestrictions':len(rels)}
info={
 'source':'OpenStreetMap via a scheduled Overpass API export',
 'endpoint':'https://overpass-api.de/api/interpreter',
 'retrievedAt':datetime.datetime.fromtimestamp(export.stat().st_mtime,datetime.timezone.utc).isoformat(timespec='seconds').replace('+00:00','Z'),
 'dataAsOf':data['osm3s']['timestamp_osm_base'],
 'attribution':'© OpenStreetMap contributors',
 'attributionUrl':'https://www.openstreetmap.org/copyright',
 'license':'ODbL 1.0','licenseUrl':'https://opendatacommons.org/licenses/odbl/1-0/',
 'area':'Inner Yangon, Myanmar',
 'bounds':{'south':16.744,'west':96.075,'north':16.875,'east':96.242},
 'query':(base/'yangon.overpass').read_text('utf-8').strip(),
 'file':'roads.json',
 'format':{'ways':'[name, OSM highway class, flags, [latE6, lonE6, ...]] in mapped order. Coordinates in millionths of a degree.',
 'flags':{'1':'car forward','2':'car reverse','4':'foot forward','8':'foot reverse'},
 'restrictions':'Car turns only. Each list contains the approach, one or more via points, exit and either "no" or "only". Coordinates use alternating latE6 and lonE6.'},
 'processing':'Filtered mapped road and path segments for car and foot access and direction. Split ways at mapped barriers where access changes. Kept turn restrictions with unambiguous connected segments.',
 'limitations':['Snapshot limited to the bounding box. Edge routes may be incomplete.','Mode access is estimated from mapped tags. Missing signs, time-based rules, road conditions, live closures and traffic are not covered.','Some turn restrictions are outside the extract, disconnected, ambiguous or on excluded roads. Verify actual road signs, crossings and access.'],
 'counts':stats}
Path('public/data/roads.json').write_bytes(payload)
Path('public/data/roads-source.json').write_text(json.dumps(info,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(stats, len(payload),len(gzip.compress(payload)))
print(Counter(row[2] for row in rows))
print(Counter(len(r) for r in rules))
print(Counter(row[1] for row in rows))
print('coords',len(coord),len(set(coord.values())))


