#!/usr/bin/env python3
"""Download a shared Scratch project as an .sb3 (and optional .meta.json).

Usage:
  fetch-sb3.py <scratch-url|id> <out.sb3> [--meta <meta.json>]
  fetch-sb3.py --check <file.sb3>   exit 0 when no asset is missing
"""
import argparse
import hashlib
import io
import json
import os
import re
import sys
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor


def http_get(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except Exception:
            if attempt == 3:
                raise


def is_complete(path: str) -> bool:
    """True when the .sb3 holds project.json and every asset it refers to."""
    try:
        with zipfile.ZipFile(path) as z:
            names = set(z.namelist())
            project = json.loads(z.read("project.json"))
        return all(
            (a.get("md5ext") or f"{a['assetId']}.{a['dataFormat']}") in names
            for t in project["targets"]
            for a in t["costumes"] + t["sounds"]
        )
    except (OSError, ValueError, KeyError, zipfile.BadZipFile):
        return False


def main() -> None:
    if len(sys.argv) == 3 and sys.argv[1] == "--check":
        raise SystemExit(0 if is_complete(sys.argv[2]) else 1)
    parser = argparse.ArgumentParser()
    parser.add_argument("source", help="Scratch project URL or numeric ID")
    parser.add_argument("output", help="Output .sb3 path")
    parser.add_argument("--meta", help="Optional path to write project metadata JSON")
    args = parser.parse_args()

    m = re.search(r"(?:projects/)?(\d+)", args.source)
    if not m:
        raise SystemExit(f"Could not extract Scratch project ID from: {args.source!r}")
    pid = m.group(1)

    meta = json.loads(http_get(f"https://api.scratch.mit.edu/projects/{pid}"))
    token = meta.get("project_token")
    if not token:
        raise SystemExit(
            f"Scratch API did not return project_token for {pid} "
            "(project may be unshared or blocked from this IP)"
        )

    raw = http_get(f"https://projects.scratch.mit.edu/{pid}?token={token}")
    # Scratch may return project.json wrapped in a ZIP, usually without any assets.
    bundled: dict[str, bytes] = {}
    if raw[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            bundled = {n: z.read(n) for n in z.namelist() if n != "project.json"}
            raw = z.read("project.json")
    try:
        project = json.loads(raw)
    except ValueError:
        raise SystemExit(f"Unsupported project format for {pid} (Scratch 2 binary?)")
    if "targets" not in project:
        raise SystemExit(f"Project {pid} is not in Scratch 3 format")

    assets: dict[str, None] = {}
    for t in project.get("targets", []):
        for a in t.get("costumes", []) + t.get("sounds", []):
            name = a.get("md5ext") or f"{a['assetId']}.{a['dataFormat']}"
            if not re.fullmatch(r"[0-9a-f]{32}\.\w{1,5}", name):
                raise SystemExit(f"Unexpected asset name: {name!r}")
            assets[name] = None

    def fetch_asset(name: str) -> tuple[str, bytes]:
        data = bundled.get(name) or http_get(f"https://assets.scratch.mit.edu/internalapi/asset/{name}/get/")
        if hashlib.md5(data).hexdigest() != name.split(".")[0]:
            raise SystemExit(f"MD5 mismatch for asset: {name}")
        return name, data

    tmp = f"{args.output}.{os.getpid()}.part"
    with ThreadPoolExecutor(8) as ex, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("project.json", raw)
        for name, data in ex.map(fetch_asset, assets):
            z.writestr(name, data)
    os.replace(tmp, args.output)

    if args.meta:
        with open(args.meta, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "id": pid,
                    "title": meta.get("title", ""),
                    "author": meta.get("author", {}).get("username", ""),
                    "assets": len(assets),
                },
                f,
                ensure_ascii=False,
                indent=2,
            )

    print(
        f"{meta.get('title', pid)} / {meta.get('author', {}).get('username', '')}: "
        f"{len(assets)} assets -> {args.output}"
    )


if __name__ == "__main__":
    main()
