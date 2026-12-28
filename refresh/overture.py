"""Export monthly Overture Places for Myanmar. Python 3.11, pyarrow 21, requests.

Distribute the resulting JSON with CDLA-Permissive 2.0, Apache 2.0 and the
Foursquare OS Places NOTICE. See https://docs.overturemaps.org/attribution/#places.
Only the selected GeoParquet row groups and columns are downloaded.
"""
from argparse import ArgumentParser
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import re
import struct
import time

import pyarrow.parquet as pq
import requests

STAC = "https://stac.overturemaps.org/"
ORIGINS = {
    "aws": "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/release/",
    "azure": "https://overturemapswestus2.blob.core.windows.net/release/",
}
COUNTRY = (92.0, 9.3, 101.2, 28.7)
# Read-ahead partition enclosing the mainland Yangon townships, not a
# jurisdiction test. Actual township queries use the app's boundary polygons.
YANGON = (95.61, 16.30, 96.85, 17.80)
COLUMNS = ("id", "geometry", "confidence", "addresses", "names", "sources",
           "operating_status", "basic_category", "taxonomy")
LICENSES = {"Apache-2.0", "CDLA-Permissive-2.0", "CC0-1.0"}
SHARD_BYTES = 3_200_000


def get(urls, span=None):
    headers = {"User-Agent": "Nearby-Places/1.0 (https://github.com/ttnb-wd/nearby)"}
    if span:
        start, end, size = span
        headers["Range"] = f"bytes={start}-{end}"
    for attempt in range(4):
        if attempt:
            time.sleep(2 ** attempt)
        try:
            with requests.Session() as session:
                session.trust_env = False
                url = urls[attempt % len(urls)]
                with session.get(url, stream=True, timeout=(10, 50), headers=headers,
                                 allow_redirects=False) as response:
                    if span:
                        if response.status_code != 206 or response.headers.get("Content-Range") != f"bytes {start}-{end}/{size}":
                            raise ValueError("Missing requested byte range")
                        content = response.content
                        if len(content) != end - start + 1:
                            raise ValueError("Partial byte range")
                        return content
                    if response.status_code != 200:
                        raise ValueError("STAC catalog unavailable")
                    return response.json()
        except (requests.RequestException, ValueError):
            if attempt == 3:
                raise


def latest():
    release = get([STAC + "catalog.json"])["latest"]
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}\.\d+", release):
        raise ValueError("Unexpected Overture release identifier")
    age = datetime.now(timezone.utc).date() - date.fromisoformat(release[:10])
    if not timedelta(0) <= age <= timedelta(days=65):
        raise ValueError("Stale or future Overture release")
    return release


def intersects(bounds):
    w, s, e, n = bounds
    return not (e < COUNTRY[0] or n < COUNTRY[1] or w > COUNTRY[2] or s > COUNTRY[3])


def partitions(release, pool):
    base = STAC + release + "/places/place/"
    collection = get([base + "collection.json"])
    items = [link["href"] for link in collection["links"] if link["rel"] == "item"]
    if not items or not all(link.startswith(base) for link in items):
        raise ValueError("Invalid Places STAC manifest")
    for item in pool.map(lambda link: get([link]), items):
        if not intersects(item["bbox"]):
            continue
        files = item["assets"]
        urls = []
        for provider, origin in ORIGINS.items():
            url = files[provider]["href"]
            if not url.startswith(origin + release + "/theme=places/type=place/") or not url.endswith(".parquet"):
                raise ValueError("Unexpected GeoParquet origin")
            urls.append(url)
        size = files["aws"]["file:size"]
        if not 8 < size == files["azure"]["file:size"]:
            raise ValueError("Parquet sizes disagree")
        yield urls, size


def overlaps(group, columns):
    def possible(name, low, high):
        stats = group.column(columns.index(name)).statistics
        return not stats or not stats.has_min_max or (stats.max >= low and stats.min <= high)
    west, south, east, north = COUNTRY
    return (possible("bbox.xmin", west, east) and possible("bbox.ymin", south, north)
            and possible("addresses.list.element.country", "MM", "MM"))


def ranges(group):
    spans = []
    for index in range(group.num_columns):
        col = group.column(index)
        if col.path_in_schema.split(".")[0] not in COLUMNS:
            continue
        start = col.dictionary_page_offset if col.has_dictionary_page else col.data_page_offset
        end = start + col.total_compressed_size - 1
        # Nearby chunks have tiny index gaps. Coalesce those gaps rather than
        # paying for a separate network round trip per nested Arrow column.
        if spans and spans[-1][1] + 4096 >= start:
            spans[-1] = (spans[-1][0], end)
        else:
            spans.append((start, end))
    return spans


def fill(path, urls, size, pool):
    # A sparse file lets Arrow decode normal Parquet pages without downloading
    # the global place database. Missing byte ranges are never used as data.
    tail = get(urls, (size - 8, size - 1, size))
    start = size - max(65536, int.from_bytes(tail[:4], "little") + 8)
    if tail[-4:] != b"PAR1" or not 0 < size - start <= min(size, 32_000_000):
        raise ValueError("Invalid GeoParquet footer")
    with path.open("wb") as stream:
        stream.write(b"PAR1")
        stream.seek(start)
        stream.write(get(urls, (start, size - 1, size)))
    metadata = pq.read_metadata(path)
    columns = [metadata.row_group(0).column(i).path_in_schema for i in range(metadata.num_columns)]
    selected = [i for i in range(metadata.num_row_groups) if overlaps(metadata.row_group(i), columns)]
    spans = [span for i in selected for span in ranges(metadata.row_group(i))]
    if not all(4 <= a <= b < start for a, b in spans):
        raise ValueError("Unexpected column offsets")
    print("Selected", len(selected), "of", metadata.num_row_groups, "row groups", flush=True)
    with path.open("r+b") as stream:
        responses = pool.map(lambda pair: get(urls, (*pair, size)), spans)
        for (offset, _), data in zip(spans, responses):
            stream.seek(offset)
            stream.write(data)
    return selected


def myanmar_rows(release, temp):
    with ThreadPoolExecutor(max_workers=6) as pool:
        for index, (urls, size) in enumerate(partitions(release, pool)):
            path = temp / f"part-{index}.parquet"
            selected = fill(path, urls, size, pool)
            with pq.ParquetFile(path) as file:
                for group in selected:
                    table = file.read_row_group(group, columns=list(COLUMNS))
                    addresses = table.column("addresses").to_pylist()
                    rows = [i for i, entries in enumerate(addresses)
                            if entries and any(a.get("country") == "MM" for a in entries)]
                    if rows:
                        yield from table.take(rows).to_pylist()
            path.unlink()


UNSAFE = re.compile(r"[<>@]|https?:|www\.|(?:\d[ .()+-]*){8,}|[\u202a-\u202e\u2066-\u2069]", re.I)
SKIP = re.compile(r"\b(?:closed|abandoned|demolished|private|military|barracks|prison|police|army|"
                  r"test|online\s*(?:shop|store|only)|residence only|under construction)\b|"
                  r"စစ်တပ်|အကျဉ်းထောင်|ရဲစခန်း|တပ်ရင်း|ပိတ်သိမ်း|အွန်လိုင်း(?:ဈေး)?ဆိုင်", re.I)
UNLISTED = {"geographic_entities", "community_and_government"}
EXCLUDED = re.compile(r"(?:^|_)(?:private|residence|residential|government|military|prison|police|"
                      r"firearm|weapon|adult_entertainment|escort|casino|gambling|non_governmental|"
                      r"corporate|b2b|industrial|political|manufacturer|advertising|warehouse|supplier)(?:_|$)")
CINEMA = re.compile(r"\b(?:cinemas?|cinemark|cineplex|ceniplex|j\s*c\s*g\s*v|mega[ -]*ace|"
                    r"movie\s*theat(?:er|re))\b|ရုပ်ရှင်ရုံ|ရုပ္ရွင္ရံု|႐ုပ္႐ွင္ရံု|ရုပ္ရွင္႐ံု", re.I)
OTHER_BUSINESS = re.compile(r"\b(?:store|shop|caf[eé]|restaurant|bubble tea|computer|electronics?|"
                            r"laptops?|curtains|home cinema|co\.?[,]?\s*ltd)\b|စားသောက်ဆိုင်|ကော်ဖီဆိုင်", re.I)
LABELS = {
    "movie_theater": "Cinema", "cinema": "Cinema", "pharmacy": "Pharmacy",
    "coffee_shop": "Cafe", "cafe": "Cafe", "bank_or_credit_union": "Bank", "atm": "ATM",
    "mobile_phone_store": "Mobile phone shop", "bookstore": "Bookshop",
    "shopping": "Shop", "tea_room": "Tea shop", "gas_station": "Fuel station",
    "college_university": "College or university", "pharmacy_and_drug_store": "Pharmacy",
}


def clean(value, length=130):
    if not isinstance(value, str):
        return ""
    text = " ".join(value.replace("\u200b", "").split())
    return text if len(text) <= length and not UNSAFE.search(text) else ""


def within(x, y, bounds):
    west, south, east, north = bounds
    return west <= x <= east and south <= y <= north


def normalize(row, counts):
    # Use the original WKB point, never a rounded bounding-box corner.
    geometry = row["geometry"]
    if not geometry or len(geometry) != 21 or geometry[0] not in (0, 1):
        return
    kind, x, y = struct.unpack(("<" if geometry[0] == 1 else ">") + "Idd", geometry[1:])
    address = next((a for a in row["addresses"] or [] if a.get("country") == "MM"), None)
    if kind != 1 or not address or not within(x, y, COUNTRY):
        return
    # Common city-center placeholders can carry hundreds of unrelated names.
    counts[round(x, 5), round(y, 5)] += 1
    if row["operating_status"] not in (None, "open") or not 0.50 <= (row["confidence"] or 0) <= 1:
        return
    names = row["names"] or {}
    name = clean(names.get("primary"))
    if (not name or not any(c.isalpha() for c in name) or SKIP.search(name)
            or name.casefold() in {"unknown", "unnamed", "no name", "home", "house", "null"}):
        return
    taxonomy = row["taxonomy"] or {}
    hierarchy = taxonomy.get("hierarchy") or []
    root = hierarchy[0] if hierarchy else ""
    basic = row["basic_category"] or ""
    primary = taxonomy.get("primary") or basic
    if (not re.fullmatch("[a-z0-9_]{2,80}", primary) or root in UNLISTED or
            EXCLUDED.search(primary) or EXCLUDED.search(basic)):
        return
    category = {"hotel": "hotel", "restaurant": "restaurant", "fast_food_restaurant": "restaurant",
                "bar": "bar"}.get(basic, "place")
    label = LABELS.get(primary, primary.replace("_", " ").capitalize())
    if label == "Cinema" or basic == "movie_theater":
        # Require independent name evidence. Some unrelated stores and cafes
        # in this release have movie_theater as their only taxonomy category.
        titles = [name, *(clean(v) for v in dict(names.get("common") or []).values())]
        if not any(CINEMA.search(v) for v in titles) or any(OTHER_BUSINESS.search(v) for v in titles):
            return
        label = "Cinema"
    sources = {(s["dataset"], s["license"]) for s in row["sources"]}
    if not sources or any(license not in LICENSES for _, license in sources):
        raise ValueError("Unexpected Overture license, review before publishing")
    if not re.fullmatch(r"[0-9a-f-]{36}", row["id"]):
        raise ValueError("Unexpected GERS identifier")
    place = dict(id="overture/" + row["id"], lat=round(y, 7), lon=round(x, 7),
                 name=name, category=category, typeLabel=label, source="overture")
    if root == "shopping":
        place["shop"] = primary
    if any(s[0] == "Foursquare" for s in sources):
        place["provider"] = "Foursquare"
    other = dict(names.get("common") or [])
    local = clean(other.get("my"))
    if local and local != name:
        place["nameLocal"] = local
    area, street = clean(address.get("locality"), 80), clean(address.get("freeform"), 160)
    if area:
        place["area"] = area
    if street and street not in (name, area):
        place["address"] = street
    return place, sources


def encode(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()


def build(rows, release, output):
    counts = Counter()
    candidates = [item for row in rows if (item := normalize(row, counts))]
    groups = {True: [], False: []}
    providers = set()
    seen = set()
    for p, sources in candidates:
        key = round(p["lon"], 5), round(p["lat"], 5)
        if counts[key] >= 8 or p["id"] in seen:
            continue
        seen.add(p["id"])
        groups[within(p["lon"], p["lat"], YANGON)].append(p)
        providers.update(sources)
    if min(map(len, groups.values())) < 3000:
        raise ValueError("Incomplete Overture coverage")
    stamp = release[:10] + "T00:00:00Z"
    meta = dict(source="Overture Maps Places", dataAsOf=stamp, release=release,
                attribution="Overture Maps Foundation and contributors. Filtered and normalized for Nearby.",
                attributionUrl="https://docs.overturemaps.org/attribution/#places",
                license="CDLA-Permissive-2.0, Apache-2.0, CC0-1.0 (by source)",
                providers=dict(sorted(providers)), coverage="Myanmar. Coordinates and operation are unverified.")
    files = {}
    output.mkdir(parents=True, exist_ok=True)
    for yangon, places in groups.items():
        print("Yangon area" if yangon else "Other regions", len(places), Counter(p["category"] for p in places))
        header = encode(dict(meta, yangon=yangon))[:-1] + b',"places":['
        bucket = bytearray(header)
        count = 0

        def flush():
            name = f"overture-{len(files)}.json"
            data = bucket + b"]}"
            (output / name).write_bytes(data)
            files[name] = dict(count=count, bytes=len(data), yangon=yangon)

        for place in sorted(places, key=lambda p: (p["category"] == "place", p["id"])):
            record = encode(place)
            if len(bucket) + 3 + len(record) > SHARD_BYTES:
                flush()
                bucket = bytearray(header)
                count = 0
            if count:
                bucket.extend(b",")
            bucket.extend(record)
            count += 1
        if count:
            flush()
    (output / "places.json").write_bytes(encode(dict(release=release, dataAsOf=stamp, files=files)))
    print(len(seen), "places in", len(files), "files")


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path(".scratch/overture"))
    args = parser.parse_args()
    release = latest()
    print("Overture Maps Places", release, flush=True)
    with TemporaryDirectory(prefix="nearby-overture-") as temp:
        build(myanmar_rows(release, Path(temp)), release, args.output)
