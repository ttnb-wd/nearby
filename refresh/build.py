"""Build in an empty directory, then stage only validated JSON in a data worktree."""
from datetime import datetime, timedelta, timezone
from http.client import HTTPException
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen
import json
import re
import shutil
import subprocess
import sys
import time

SOURCE = Path(__file__).resolve().parent
PBF = "https://download.geofabrik.de/asia/myanmar-latest.osm.pbf"
INPUTS = (
    "bus/stops.json", "search/source.json", "towns/nodes.json",
    "streets/yangon-roads.json", "transit/osm-routes.json",
    "transit/osm-ways.json", "transit/ages.tsv",
)
CONVERTERS = (
    "bus/convert.mjs", "search/extract.mjs", "towns/prepare.py",
    "streets/extract.py", "streets/streetsearch.py", "transit/prepare.mjs",
)
REQUIRED = {
    "bus-stops.json", "myanmar-towns.json", "yangon.json", "yangon-search.json",
    "yangon-streets.json", "yangon-transit.json", "roads-source.json", "roads.json",
    "mm-junctions.json", "mm-venues-0.json", "mm-other-0.json", "mm-roads-0.json",
}
SHARD = re.compile(r"mm-(?:venues|other|roads)-(?:0|[1-9][0-9]*)\.json")


def run(root, script, *args):
    # Do not stream third-party map labels into workflow logs or command syntax.
    interpreter = "node" if script.endswith(".mjs") else sys.executable
    print("Running", script, flush=True)
    subprocess.run([interpreter, "refresh/" + script, *args], cwd=root, check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def pull(root):
    # pull.py validates each response before saving. Retry only missing sources,
    # so a single busy Overpass server does not trigger seven repeated queries.
    missing = INPUTS
    for delay in (0, 30, 90):
        time.sleep(delay)
        failed = False
        try:
            run(root, "pull.py", *missing)
        except subprocess.CalledProcessError:
            failed = True
        missing = [name for name in INPUTS if not (root / "refresh" / name).is_file()]
        if not missing:
            if failed:
                raise RuntimeError("Overpass validation failed")
            return
        print("Still missing:", ", ".join(missing))
    raise RuntimeError("Incomplete Overpass export")


def download_pbf(path):
    request = Request(PBF, headers={"User-Agent": "Nearby-OSM-Refresh/1.0 (https://github.com/ttnb-wd/nearby)"})
    for delay in (0, 10, 25):
        time.sleep(delay)
        try:
            if delay != 10:
                # Prefer the runner's IPv4 network and system trust store.
                subprocess.run(["curl","-4","--silent","--show-error","--fail","--location",
                                "--proto","=https","--proto-redir","=https","--connect-timeout","25",
                                "--max-time","500","--output",str(path),PBF],check=True)
                if path.stat().st_size < 100_000_000:
                    raise OSError("Invalid Myanmar extract")
                return
            with urlopen(request, timeout=120) as response, path.open("wb") as output:
                expected = int(response.headers.get("Content-Length", 0))
                if response.status != 200:
                    raise OSError("Incomplete PBF response")
                shutil.copyfileobj(response, output, length=1024 * 1024)
                size = output.tell()
                if size < 100_000_000 or (expected and size != expected):
                    raise OSError("Truncated PBF")
            return
        except (OSError, ValueError, HTTPException, subprocess.CalledProcessError) as error:
            print("PBF download failed:", type(error).__name__, str(error)[:200],flush=True)
    raise RuntimeError("Could not download a complete Myanmar extract")


def check_directory(directory, worktree=False):
    names = set()
    for path in directory.iterdir():
        if worktree and path.name == ".git":
            continue
        if (path.is_symlink() or not path.is_file() or
                not (path.name in REQUIRED or SHARD.fullmatch(path.name) or path.name == "catalog.json")):
            raise RuntimeError("Unexpected file in snapshot directory")
        names.add(path.name)
    return names


def read_catalog(directory):
    catalog = json.loads((directory / "catalog.json").read_bytes())
    if catalog.get("version") != 1 or not isinstance(catalog.get("files"), dict):
        raise ValueError("Invalid snapshot catalog")
    return catalog["files"]


def stamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def stage(data, target):
    previous = check_directory(target, worktree=True)
    old = read_catalog(target) if previous else {}
    names = check_directory(data)
    files = read_catalog(data)
    if not REQUIRED.issubset(files) or names != set(files) | {"catalog.json"} or "catalog.json" in files:
        raise ValueError("Catalog and output files do not match")
    now = datetime.now(timezone.utc)
    for name, info in files.items():
        contents = (data / name).read_bytes()
        if len(contents) != info["bytes"] or info["count"] < 1:
            raise ValueError("Invalid size or record count for " + name)
        payload = json.loads(contents)
        actual = files["roads-source.json"]["dataAsOf"] if name == "roads.json" else payload["dataAsOf"]
        when = stamp(info["dataAsOf"])
        max_age = timedelta(hours=72 if name.startswith("mm-") else 12)
        if stamp(actual) != when or not now - max_age < when <= now + timedelta(minutes=5):
            raise ValueError("Stale or inconsistent timestamp for " + name)
        if name in old and when < stamp(old[name]["dataAsOf"]):
            raise ValueError("Refusing to replace newer data for " + name)
    # A smaller extract can have fewer numbered shards than yesterday's.
    for name in previous - names:
        (target / name).unlink()
    for name in sorted(files):
        shutil.copyfile(data / name, target / name)
    shutil.copyfile(data / "catalog.json", target / "catalog.json")
    print("Validated", len(files), "data files and catalog.json")


def main(target):
    if not (target / ".git").is_file() or target == SOURCE.parent or not __debug__:
        raise RuntimeError("Expected a separate data worktree and enabled assertions")
    check_directory(target, worktree=True)
    with TemporaryDirectory(prefix="nearby-refresh-") as temp:
        root = Path(temp)
        # Never reuse prior intermediates, the app bundle, or an old PBF shard.
        for path in SOURCE.rglob("*"):
            if path.suffix in {".py", ".mjs", ".overpass"} and path.is_file() and not path.is_symlink():
                dest = root / "refresh" / path.relative_to(SOURCE)
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, dest)
        pull(root)
        for converter in CONVERTERS:
            run(root, converter)
        pbf = root / "myanmar-latest.osm.pbf"
        download_pbf(pbf)
        run(root, "country.py", str(pbf))
        run(root, "junctions.py", str(pbf))
        run(root, "manifest.py")
        stage(root / "public" / "data", target)


if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve(strict=True))
