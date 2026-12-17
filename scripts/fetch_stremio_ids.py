#!/usr/bin/env python3
"""Stremio ids of One Pace episodes in the second One Pace addon (src/data/data.json).

The guide's Stremio links open One Pace episodes through the One Pace addon at
onepace.arl.sh (meta "onepace", episodes "EH_1"). The One Pace addon at onepace.e6ip.com
(P2P / Debrid) lists the same releases under "pp_onepacee", numbered like onepace.net, and
has some the first one lacks. You pick the addon in Preferences; this script finds each
episode in the second one:

  * `stremioAddons: {"e6ip": "pp_onepacee/EH_1"}` on One Pace episodes and specials;
  * meta.stremioSeasons.e6ip: the arl.sh season number -> the e6ip one, for the season
    links in the section details.

An episode is matched by its arc code and onepace.net number, checked against its title,
otherwise by title alone. If an addon cannot be reached nothing changes.

Usage:  python3 -I scripts/fetch_stremio_ids.py
"""
import difflib
import json
import os
import re
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "src", "data", "data.json")
ARL = "https://onepace.arl.sh/meta/series/onepace.json"
E6 = "https://onepace.e6ip.com/meta/series/pp_onepacee.json"
E6_META = "pp_onepacee"


def videos(url):
    req = urllib.request.Request(url, headers={"User-Agent": "one-pace-guide/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)["meta"]["videos"]


def norm(text):
    text = re.sub(r"\[[^\]]*\]|\([^)]*\)", " ", (text or "").lower())
    text = text.replace("-san", "").replace("mr. ", "")
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def alike(a, b):
    a, b = norm(a), norm(b)
    return bool(a and b) and (a in b or b in a or difflib.SequenceMatcher(None, a, b).ratio() >= 0.6)


def main():
    try:
        arl, e6 = videos(ARL), videos(E6)
    except Exception as exc:
        print(f"  Stremio ids skipped: {exc}", file=sys.stderr)
        return
    by_code = {v["id"]: v for v in e6}
    prefix = lambda code: code.rsplit("_", 1)[0]

    data = json.load(open(DATA, encoding="utf-8"))
    eps = [(g, e) for s in data["sagas"] for n in s["nodes"] for g in n["groups"] for e in g["episodes"]]

    # onepace.net arc slug -> addon code prefix ("egghead" -> "EH"), from the existing links.
    arc_prefix = {}
    for _, e in eps:
        m = re.search(r"/onepace/([A-Za-z_]+)_[\d.]+$", e["links"].get("stremio") or "")
        w = re.search(r"/watch#(.+?)-\d+$", e["links"].get("onepace") or "")
        if m and w:
            arc_prefix.setdefault(w.group(1), m.group(1))

    found = 0
    for g, e in eps:
        e.pop("stremioAddons", None)
        title = e.get("fullTitle") or e["title"]
        hit = None
        w = re.search(r"/watch#(.+?)-(\d+)$", e["links"].get("onepace") or "")
        if w and w.group(1) in arc_prefix:
            code = f"{arc_prefix[w.group(1)]}_{int(w.group(2))}"
            if code in by_code and alike(by_code[code]["title"], title):
                hit = code
            else:  # same arc, matched by title; else the number alone (titles translated differently)
                same = [v for v in e6 if prefix(v["id"]) == arc_prefix[w.group(1)] and alike(v["title"], title)]
                hit = same[0]["id"] if len(same) == 1 else code if code in by_code and not same else None
        elif g["kind"] in ("special", "theatre") and (e["links"].get("onepace") or e["links"].get("stremio")):
            specials = [v for v in e6 if v["id"].startswith("pp_special") and norm(v["title"]) and norm(v["title"]) in norm(title)]
            hit = specials[0]["id"] if len(specials) == 1 else None
        if hit:
            e["stremioAddons"] = {"e6ip": f"{E6_META}/{hit}"}
            found += 1

    # Season links: arl.sh season -> e6ip season, through the arc codes in each.
    e6_season = {prefix(v["id"]): v["season"] for v in e6 if v.get("season")}
    seasons = {}
    for v in arl:
        s = e6_season.get(prefix(v["id"]))
        if v.get("season") and s:
            seasons.setdefault(str(v["season"]), s)
    data["meta"]["stremioSeasons"] = {"e6ip": seasons}

    with open(DATA, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    total = sum(1 for _, e in eps if re.search(r"/watch#.+-\d+$", e["links"].get("onepace") or ""))
    print(f"Stremio ids: {found} episodes found in the e6ip addon ({total} One Pace episodes in the guide)")


if __name__ == "__main__":
    main()
