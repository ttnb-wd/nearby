"""Publish public mapped signals and railway crossings, never assumed waiting times."""
from datetime import datetime, timezone, timedelta
from pathlib import Path
import sys, json, osmium

nodes = osmium.FileProcessor(sys.argv[1], osmium.osm.NODE)
stamp = nodes.header.get('osmosis_replication_timestamp')
age = datetime.now(timezone.utc) - datetime.fromisoformat(stamp.replace('Z', '+00:00'))
assert -300 < age.total_seconds() < timedelta(days=3).total_seconds()
points = set()
for node in nodes.with_filter(osmium.filter.KeyFilter('highway', 'railway')):
    tags = node.tags
    if not node.location.valid() or tags.get('access') in ('private', 'no', 'military'):
        continue
    if any(tags.get(k) not in (None, 'no') for k in ('abandoned', 'disused', 'proposed', 'construction')):
        continue
    if tags.get('highway') == 'traffic_signals' and tags.get('traffic_signals') not in ('inactive','disused','no'):
        kind = 'signal'
    elif tags.get('railway') == 'level_crossing':
        kind = 'crossing'
    else:
        continue
    x, y = node.location.lon, node.location.lat
    if 92 < x < 102 and 9 < y < 29:
        points.add((round(x, 7), round(y, 7), kind))
assert len(points) > 100
data = dict(source='OpenStreetMap via Geofabrik', dataAsOf=stamp, attribution='© OpenStreetMap contributors',
            license='ODbL 1.0', points=sorted(points))
Path('public/data/mm-junctions.json').write_text(json.dumps(data, separators=(',', ':')), encoding='utf-8')
print('Extracted', len(points), 'junction nodes,', sum(t == 'signal' for _, _, t in points), 'signals as of', stamp)
