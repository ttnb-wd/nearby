"""Publish a catalog only when every group has fresh, usable source data."""
from pathlib import Path
import json,re,datetime as dt
folder=Path('public/data')
minimum={'mm-junctions':100,'yangon':150,'yangon-search':8500,'yangon-streets':3200,'yangon-transit':250,'bus-stops':1300,
         'roads':19000,'roads-source':1,'myanmar-towns':450,'mm-venues-0':1000,'mm-roads-0':1000,'mm-other-0':1000}
files={}
for path in sorted(folder.glob('*.json')):
    if path.stem not in minimum and not re.fullmatch('mm-(roads|venues|other)-[0-9]{1,2}',path.stem):continue
    obj=json.loads(path.read_bytes())
    stamp=obj.get('dataAsOf') or (json.loads((folder/'roads-source.json').read_bytes())['dataAsOf'] if path.stem=='roads' else '')
    age=dt.datetime.now(dt.timezone.utc)-dt.datetime.fromisoformat(stamp.replace('Z','+00:00'))
    assert -300 < age.total_seconds() < (72 if path.stem.startswith('mm-') else 16)*3600, path.name
    count=len(obj['points']) if path.stem=='mm-junctions' else len(obj.get('places',obj.get('ways',obj.get('routes',[1] if path.stem=='roads-source' else []))))
    size=path.stat().st_size
    assert count>=minimum.get(path.stem,1) and 0<size<4100000,path.name
    files[path.name]=dict(dataAsOf=stamp,bytes=size,count=count)
assert all(name+'.json' in files for name in minimum)
(folder/'catalog.json').write_text(json.dumps(dict(version=1,files=files),indent=2)+'\n',encoding='utf8')
print('Valid catalog',len(files),'files')
