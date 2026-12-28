"""Convert a single Overpass node export to a compact offline search index."""
import json
import re
from collections import Counter
from pathlib import Path

src = Path(__file__).parent
snapshot = json.loads((src / "nodes.json").read_text("utf-8"))
assert not snapshot.get("remark")
query = (src / "myanmar.overpass").read_text("utf-8").strip()
out = {
    "dataAsOf": snapshot["osm3s"]["timestamp_osm_base"],
    "source": "OpenStreetMap via Overpass API",
    "license": "ODbL 1.0",
    "query": query,
    "places": [],
}
alias_keys = [
    "name", "name:my", "int_name", "name:my-Latn",
    "alt_name", "alt_name:my", "alt_name:en",
    "loc_name", "loc_name:my", "loc_name:en",
    "short_name", "short_name:my", "short_name:en",
    "official_name", "official_name:my", "official_name:en",
    "old_name", "old_name:my", "old_name:en",
    "reg_name", "name:shn", "name:mnw", "name:prk",
]
for node in snapshot["elements"]:
    t = node["tags"]
    assert node["type"] == "node" and t["place"] in ("town", "city")
    name = (t.get("name:en") or t.get("int_name") or t["name"]).strip()
    local = (t.get("name:my") or t["name"]).strip()
    row = {"id": "node/" + str(node["id"]), "name": name}
    if local != name and re.search(r"[\u1000-\u109f]", local):
        row["nameLocal"] = local
    seen = {name.casefold(), row.get("nameLocal", "").casefold()}
    aliases = []
    for key in alias_keys:
        for value in t.get(key, "").split(";"):
            value = value.strip()
            if not value or value.casefold() in seen:
                continue
            assert not re.search(r"\d{5}|@|://", value)
            aliases.append(value)
            seen.add(value.casefold())
    if aliases:
        row["aliases"] = aliases
    row.update(category="place", typeLabel=t["place"].title(), country="Myanmar",
               area="Myanmar", lat=node["lat"], lon=node["lon"], zoom=12)
    assert name and 9 <= row["lat"] <= 29 and 92 <= row["lon"] <= 102
    assert not re.search(r"\d{5}|@|://", name + local)
    out["places"].append(row)

places = out["places"]
places.sort(key=lambda p: (p["typeLabel"], p["name"].casefold(), p["id"]))
assert len(set(p["id"] for p in places)) == len(places)
for en, my in {"Yangon":"ရန်ကုန်", "Mandalay":"မန္တလေး", "Nay Pyi Taw":"နေပြည်တော်"}.items():
    city = next(p for p in places if p["name"] == en and p["typeLabel"] == "City")
    assert city["nameLocal"] == my
    print(city)
dest = src.parent.parent / "public/data/myanmar-towns.json"
dest.write_bytes(json.dumps(out,ensure_ascii=False,separators=(",", ":")).encode("utf-8"))
print(Counter(p["typeLabel"] for p in places), "bytes", dest.stat().st_size)
print("Dual labels", sum("nameLocal" in p for p in places), "alias total", sum(len(p.get("aliases", [])) for p in places))
print("Burmese or other Myanmar script labels",sum(bool(re.search(r"[\u1000-\u109f]",p["name"] + p.get("nameLocal", ""))) for p in places))

