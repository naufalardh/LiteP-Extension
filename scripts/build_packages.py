#!/usr/bin/env python3
"""Build reproducible .sflx packages from sources/ and refresh registry.json."""

import argparse
import hashlib
import io
import json
from datetime import datetime, timezone
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]


def package(source):
    manifest = json.loads((source / "manifest.json").read_text())
    files = ["manifest.json", "index.js"] + ([manifest["icon"]] if manifest.get("icon") else [])
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as archive:
        for name in files:
            entry = ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, (source / name).read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
    return manifest, buffer.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Fail if packages or registry are stale")
    args = parser.parse_args()
    registry_path = ROOT / "registry.json"
    registry = json.loads(registry_path.read_text())
    today = datetime.now(timezone.utc).strftime("%Y-%m-%dT00:00:00Z")
    stale, changed = [], False
    for source in sorted(p for p in (ROOT / "sources").iterdir() if p.is_dir()):
        manifest, data = package(source)
        digest = hashlib.sha256(data).hexdigest()
        entry = next((e for e in registry["extensions"] if e["id"] == manifest["name"]), None)
        if entry is None:
            parser.error(f"registry.json has no entry for {manifest['name']}")
        destination = ROOT / "extensions" / Path(entry["download_url"]).name
        if destination.exists() and destination.read_bytes() == data and entry["version"] == manifest["version"] and entry["sha256"] == digest:
            print(f"{source.name} {manifest['version']} {digest} (up to date)")
            continue
        if args.check:
            stale.append(source.name)
            continue
        destination.write_bytes(data)
        entry.update(version=manifest["version"], sha256=digest, updated_at=today,
                     description=manifest.get("description", entry.get("description")),
                     min_app_version=manifest.get("minAppVersion", entry.get("min_app_version")))
        changed = True
        print(f"{source.name} {manifest['version']} {digest}")
    if stale:
        parser.exit(1, "Stale packages: " + ", ".join(stale) + "\n")
    if changed:
        registry["updated_at"] = today
        registry_path.write_text(json.dumps(registry, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
