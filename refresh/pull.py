"""Build the Yangon and towns indexes from fresh OSM responses. Fail closed on missing or stale inputs."""
from pathlib import Path
from datetime import datetime,timezone,timedelta
import subprocess, urllib.request, urllib.parse, json, time, sys

base=Path('refresh')
Path('public/data').mkdir(parents=True, exist_ok=True)
def load(path,output,minimum):
    q=(base/path).read_text(encoding='utf8').strip()
    target=base/output
    for endpoint in ['https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter']:
        try:
            print('Requesting',path,flush=True)
            req=urllib.request.Request(endpoint+'?'+urllib.parse.urlencode({'data':q}),headers={'User-Agent':'Nearby-OSM-Refresh/1.0 (https://github.com/ttnb-wd/nearby)'})
            with urllib.request.urlopen(req,timeout=105) as response:
                raw=response.read()
            if output.endswith('.json'):
                result=json.loads(raw)
                assert not result.get('remark') and len(result['elements'])>=minimum
                stamp=datetime.fromisoformat(result['osm3s']['timestamp_osm_base'].replace('Z','+00:00'))
                assert datetime.now(timezone.utc)-timedelta(hours=12) < stamp
            else:
                assert raw.startswith(b'@id') and raw.count(b'\n')>=minimum
            target.write_bytes(raw)
            print('Retrieved',target,len(raw),flush=True)
            return
        except Exception as e:
            print(type(e).__name__,str(e)[:100],flush=True)
            time.sleep(5)
    raise RuntimeError('Could not validate '+path)
if __name__=='__main__':
    steps=[
     ('bus/stops.overpass','bus/stops.json',1300),
     ('search/query.overpass','search/source.json',8000),
     ('towns/myanmar.overpass','towns/nodes.json',450),
     ('streets/yangon.overpass','streets/yangon-roads.json',19000),
     ('transit/routes.overpass','transit/osm-routes.json',1500),
     ('transit/ways.overpass','transit/osm-ways.json',1000),
     ('transit/dates.overpass','transit/ages.tsv',100)]
    errors=[]
    for path,target,count in steps:
        if len(sys.argv)>1 and target not in sys.argv[1:]: continue
        try: load(path,target,count)
        except Exception: errors.append(path)
        time.sleep(2)
    if errors: raise RuntimeError('Incomplete source export: '+str(errors))
