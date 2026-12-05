#!/usr/bin/env python3
"""Add newly released episodes to the guide (src/data/data.json).

Run by .github/workflows/new-episodes.yml, which opens a pull request with the changes.

* One Pace: new releases on onepace.net (onepace.net/en/watch) of an arc already in the
  guide are added after its last release, with the next Pace numbers (later ones shift).
  In Egghead, the Kuma Cut / Shaved Egghead episodes One Pace now covers move into the
  overlapping section (the alternative when you follow One Pace), like Wano does in
  sync_wano.py (which handles Wano itself). When One Pace starts an arc the guide follows
  with the original anime (Elbaph), it becomes the main route and the original episodes it
  covers become the alternative.
* Original anime: episodes that have aired since (Trakt) are added to the last arc that
  follows the original anime.
* Netflix Live Action and THE ONE PIECE (the WIT Studio remake): aired episodes (Trakt) of
  a season listed in scripts/new-episodes.json are added to the arc given there. Seasons
  not listed there are only reported, so they can be placed by hand.

New entries get no rating here: the build's rating scripts fill those in. Episode titles
are shortened the way the guide does it, to keep them spoiler-light; they are worth a
look in the pull request.

A short report goes to stdout and, if NEW_EPISODES_REPORT is set, to that file
(markdown, used as the pull request body). Nothing is written if nothing is new.

Usage:  python3 -I scripts/sync_new_episodes.py
"""
import datetime
import importlib.util
import json
import os
import re
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "src", "data", "data.json")
CONFIG = os.path.join(ROOT, "src", "config.ts")
VERSIONS = os.path.join(ROOT, "src", "lib", "versions.ts")
PLACES = os.path.join(ROOT, "scripts", "new-episodes.json")
UA = {"User-Agent": "one-pace-guide/1.0"}
ANIME_IMDB = "tt0388629"
# Arcs whose One Pace releases another script follows.
SKIP_ARCS = {"wano"}
SKIP_PATTERN = re.compile(r"april-fools")  # joke releases

sys.dont_write_bytecode = True
_spec = importlib.util.spec_from_file_location("sync_wano", os.path.join(ROOT, "scripts", "sync_wano.py"))
sync_wano = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sync_wano)
terms, shift_pace_text, last_number = sync_wano.terms, sync_wano.shift_pace_text, sync_wano.last_number

NO_LINKS = {"onepace": None, "stremio": None, "netflix": None, "mega": None, "drive": None, "nyaa": None, "other": None}


def get(url, headers=None, raw=False):
    req = urllib.request.Request(url, headers={**UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=60) as r:
        body = r.read().decode("utf-8")
    return body if raw else json.loads(body)


def client_id():
    m = re.search(r"traktClientId:\s*'([^']+)'", open(CONFIG, encoding="utf-8").read())
    return m.group(1) if m else os.environ.get("TRAKT_CLIENT_ID", "")


def trakt_seasons(cid, show):
    return get(f"https://api.trakt.tv/shows/{show}/seasons?extended=full,episodes",
               {"trakt-api-version": "2", "trakt-api-key": cid})


def short(title, keep):
    """The guide's spoiler-light titles: the first words and an ellipsis."""
    words = (title or "").split()
    return title if len(words) <= keep + 1 else " ".join(words[:keep]) + "…"


def numbers(text):
    return [int(x) for x in re.findall(r"\d+", text or "")]


def nodes(data):
    return [n for s in data["sagas"] for n in s["nodes"]]


def entries(data):
    return [(s, n, g, e) for s in data["sagas"] for n in s["nodes"] for g in n["groups"] for e in g["episodes"]]


def widen_pace(text, first, last):
    """'Pace 453–474' -> 'Pace 453–476' (or a new 'Pace a–b')."""
    if not text:
        return f"Pace {first}–{last}" if first != last else f"Pace {first}"
    m = re.search(r"(Pace(?::)? (?:Eps )?)(\d+)(?:[–-](\d+))?", text)
    if not m:
        return text
    lo, hi = min(int(m.group(2)), first), max(int(m.group(3) or m.group(2)), last)
    return text[:m.start()] + f"{m.group(1)}{lo}–{hi}" + text[m.end():]


def relabel_range(label, lo, hi):
    """'One Pace - Egghead (21–22)' -> '... (21–24)' ('(01)' for one episode)."""
    span = f"{lo:02d}" if lo == hi else f"{lo:02d}\u2013{hi:02d}"
    return re.sub(r"\((\d+)(?:[–-](\d+))?\)", f"({span})", label, count=1)


# ---- One Pace ---------------------------------------------------------------

def unescape(text):
    """Text from the page's script data ("\\u0026" and the like)."""
    try:
        return json.loads(f'"{text}"')
    except ValueError:
        return text


def onepace_releases(html):
    """{arc slug: {number: {title, chapters, anime}}} from onepace.net/en/watch."""
    out = {}
    for m in re.finditer(r'"slug":"([a-z0-9-]+?)-(\d+)","part":', html):
        arc, n = m.group(1), int(m.group(2))
        seg = html[m.start(): m.start() + 3000]
        title = re.search(r'"title":"(.*?)","titleRepeats', seg)
        ch = re.search(r'"chapters":\{"terms":\[(.*?)\]', seg)
        ep = re.search(r'"episodes":\{"terms":\[(.*?)\]', seg)
        out.setdefault(arc, {}).setdefault(n, {
            "title": unescape(title.group(1)) if title else "",
            "chapters": terms(ch.group(1) if ch else ""),
            "anime": terms(ep.group(1) if ep else ""),
        })
    return out


def shift_after(data, start, by):
    """Make room for `by` new Pace numbers at `start` (same as sync_wano.py)."""
    for s in data["sagas"]:
        s["pace"] = shift_pace_text(s.get("pace"), start, by)
        for n in s["nodes"]:
            n["pace"] = shift_pace_text(n.get("pace"), start, by)
            for g in n["groups"]:
                if g.get("info") and g["info"].get("text"):
                    g["info"]["text"] = shift_pace_text(g["info"]["text"], start, by)
                for e in g["episodes"]:
                    if e.get("paceNumber") and e["paceNumber"] >= start:
                        e["paceNumber"] += by
                    for k in ("pace", "meta"):
                        e[k] = shift_pace_text(e.get(k), start, by)
    data["meta"]["paceNumberedCount"] = data["meta"].get("paceNumberedCount", 0) + by


def onepace_entry(group_id, arc, arc_title, n, r, pace):
    meta = " • ".join(x for x in (f"Pace {pace}" if pace else None,
                                       f"Anime {r['anime']}" if r["anime"] else None,
                                       f"Ch. {r['chapters']}" if r["chapters"] else None) if x)
    head = f"{arc_title} {n:02d}"
    return {
        "title": f"{head} - {short(r['title'], 3)}" if r["title"] else head,
        "fullTitle": r["title"] or head, "rating": None, "tierColor": None,
        "pace": f"Pace {pace}" if pace else None, "paceNumber": pace,
        "anime": r["anime"] or None, "chapters": r["chapters"] or None, "meta": meta, "description": None,
        "links": {**NO_LINKS, "onepace": f"https://onepace.net/en/watch#{arc}-{n:02d}"},
        "canon": True, "id": f"{group_id}:{arc}-{n:02d}", "notes": [],
    }


def kuma_handoff(data, node, report):
    """Kuma Cut / Shaved Egghead episodes One Pace now covers join the overlapping section."""
    groups = {g["id"]: g for g in node["groups"]}
    overlap = groups.get("kuma-cut")
    rest = [groups[k] for k in ("kuma-cut-04-09", "shaved-egghead") if k in groups]
    if not overlap:
        return
    covered = max(last_number(e.get("anime")) for g in node["groups"] if g["kind"] == "onepace" for e in g["episodes"])
    moved = []
    for g in rest:
        while g["episodes"] and last_number(g["episodes"][0].get("anime")) <= covered:
            moved.append(g["episodes"].pop(0))
    if not moved:
        return
    overlap["episodes"] += moved
    overlap["label"] = relabel_range(overlap["label"], 1, len(overlap["episodes"]))
    for g in rest:
        nums = [int(e["title"].split(" ")[0]) for e in g["episodes"] if re.match(r"\d+ ", e["title"])]
        if nums:
            g["label"] = relabel_range(g["label"], nums[0], nums[-1])
    node["groups"] = [g for g in node["groups"] if g["episodes"] or g not in rest]
    # Preferences > Egghead: the One Pace option's description.
    op_last = max(int(m.group(1)) for g in node["groups"] if g["kind"] == "onepace" for e in g["episodes"]
                  for m in [re.search(r"#egghead-(\d+)$", e["links"].get("onepace") or "")] if m)
    nxt = next((g["episodes"][0]["title"] for g in rest if g["episodes"]), None)
    then = f", then Kuma Cut from {nxt.split(' ')[0]}" if nxt else ""
    src = open(VERSIONS, encoding="utf-8").read()
    src = re.sub(r"title: 'Egghead 01-\d+(?:, then Kuma Cut from \d+)?' \}",
                 f"title: 'Egghead 01-{op_last:02d}{then}' }}", src, count=1)
    open(VERSIONS, "w", encoding="utf-8").write(src)
    report.append(f"Egghead: {len(moved)} Kuma Cut / Shaved Egghead episodes are now the alternative to One Pace")


def sync_onepace(data, releases, report):
    all_nodes = nodes(data)
    order = {n["id"]: i for i, n in enumerate(all_nodes)}
    have = {}
    for _, n, g, e in entries(data):
        m = re.search(r"#([a-z0-9-]+?)-(\d+)$", e["links"].get("onepace") or "")
        if m:
            have.setdefault(m.group(1), []).append((int(m.group(2)), n, g, e))
    added = 0
    for arc, eps in releases.items():
        if arc in SKIP_ARCS or SKIP_PATTERN.search(arc):
            continue
        if arc in have:
            last_n, node, group, last_e = max(have[arc], key=lambda x: x[0])
            new = sorted(k for k in eps if k > last_n)
            if not new:
                continue
            head = re.match(r"(.*?) \d+\b", last_e["title"])
            arc_title = head.group(1) if head else arc
            id_prefix = last_e["id"].split(":")[0]
            start = (last_e.get("paceNumber") or 0) + 1 if last_e.get("paceNumber") else None
        else:
            node = next((n for n in all_nodes if n["id"] == f"{arc}-arc" and n["type"] == "arc"), None)
            if not node:
                report.append(f"One Pace: {arc} {', '.join(map(str, sorted(eps)))} is not in the guide (place it by hand)")
                continue
            new = sorted(eps)
            arc_title = node["title"].removesuffix(" Arc")
            before = [e.get("paceNumber") or 0 for _, n, _, e in entries(data) if order[n["id"]] < order[node["id"]]]
            start = max(before) + 1
            group = {"id": f"one-pace-{arc}", "label": f"One Pace - {arc_title} (01)", "kind": "onepace",
                     "canonPath": True, "isAlternative": False, "defaultOpen": True, "rating": None, "notes": [],
                     "info": {"links": [{"label": "One Pace Web", "url": f"https://onepace.net/en/watch#{arc}"}], "text": ""},
                     "episodes": []}
            node["groups"].insert(0, group)
            id_prefix = group["id"]
        if start:
            shift_after(data, start, len(new))
        for i, k in enumerate(new):
            group["episodes"].append(onepace_entry(id_prefix, arc, arc_title, k, eps[k], start + i if start else None))
        nums = [int(m.group(1)) for e in group["episodes"] for m in [re.search(r"-(\d+)$", e["links"]["onepace"] or "")] if m]
        group["label"] = relabel_range(group["label"], min(nums), max(nums))
        if start:
            last = start + len(new) - 1
            node["pace"] = widen_pace(node.get("pace"), start, last)
            saga = next(s for s in data["sagas"] if node in s["nodes"])
            saga["pace"] = widen_pace(saga.get("pace"), start, last)
            if group.get("info") and "Pace" in (group["info"].get("text") or ""):
                group["info"]["text"] = widen_pace(group["info"]["text"], start, last)
        added += len(new)
        report.append(f"One Pace: added {arc_title} {new[0]:02d}" + (f"–{new[-1]:02d}" if len(new) > 1 else ""))
        if arc not in have:
            one_pace_takes_over(node, group, report)
        if node["id"] == "egghead-arc":
            kuma_handoff(data, node, report)
    return added


def one_pace_takes_over(node, op_group, report):
    """One Pace started an arc the guide followed with the original anime."""
    covered = max(last_number(e.get("anime")) for e in op_group["episodes"])
    for g in node["groups"]:
        if g["kind"] != "original" or g["isAlternative"] or g is op_group:
            continue
        moved = [e for e in g["episodes"] if last_number(e.get("anime")) <= covered]
        if not moved:
            continue
        g["episodes"] = [e for e in g["episodes"] if e not in moved]
        g["notes"] = [x for x in g["notes"] if "has not reached" not in x]
        alt = {"id": f"{g['id']}-alternative", "label": "Original Anime (Alternative)", "kind": "original",
               "canonPath": False, "isAlternative": True, "defaultOpen": False, "rating": None, "notes": [],
               "episodes": [{**e, "canon": False} for e in moved]}
        node["groups"].insert(node["groups"].index(op_group) + 1, alt)
        nums = [n for e in g["episodes"] for n in numbers(e.get("anime"))]
        if nums:
            g["label"] = re.sub(r"\(Eps [^)]*\)", f"(Eps {min(nums)}–{max(nums)})", g["label"])
        else:
            node["groups"].remove(g)
        report.append(f"{node['title']}: One Pace is the main route now; {len(moved)} original episodes became the alternative")
        break


# ---- Original anime ---------------------------------------------------------

def sync_anime(data, seasons, today, report):
    """New aired anime episodes go to the last arc followed with the original anime."""
    target = None
    for n in nodes(data):
        for g in n["groups"]:
            if g["kind"] == "original" and g["canonPath"] and not g["isAlternative"]:
                target = (n, g)
    if not target:
        return 0
    node, group = target
    known = max(n for _, _, _, e in entries(data) for n in numbers(e.get("anime")) if n < 5000)
    aired = []
    for se in seasons:
        if se["number"] == 0:
            continue
        for ep in se.get("episodes", []):
            n, when = ep.get("number_abs"), (ep.get("first_aired") or "")[:10]
            if n and n > known and when and when <= today:
                aired.append((n, se["number"], ep["number"], ep.get("title") or "", when))
    aired.sort()
    for n, sn, en, title, when in aired:
        path = f"/detail/series/{ANIME_IMDB}/{ANIME_IMDB}%3A{sn}%3A{en}"
        group["episodes"].append({
            "title": f"Episode {n:04d} (S{sn}E{en})" + (f" - {short(title, 2)}" if title else ""),
            "fullTitle": title or f"Episode {n}", "rating": None, "tierColor": None, "pace": None, "paceNumber": None,
            "anime": str(n), "chapters": None, "meta": f"Anime {n}", "description": None,
            "links": {**NO_LINKS, "stremio": f"https://web.stremio.com/#{path}"},
            "canon": True, "id": f"{group['id']}:{path}", "notes": [],
        })
    if aired:
        nums = [x for e in group["episodes"] for x in numbers(e.get("anime"))]
        group["label"] = re.sub(r"\(Eps [^)]*\)", f"(Eps {min(nums)}–{max(nums)})", group["label"])
        node["anime"] = re.sub(r"[–-]\d+\+?$", f"–{max(nums)}+", node.get("anime") or f"{min(nums)}")
        report.append(f"Original anime: added episodes {aired[0][0]}" + (f"–{aired[-1][0]}" if len(aired) > 1 else "")
                      + f" to {node['title']}")
    return len(aired)


# ---- Live Action and THE ONE PIECE -----------------------------------------

SERIES = {
    # key in new-episodes.json: (group id, label, kind, isAlternative)
    "liveAction": ("one-piece-netflix-live-action", "ONE PIECE Netflix Live Action", "netflix", False),
    "remake": ("the-one-piece-remake", "THE ONE PIECE (Netflix anime remake)", "remake", True),
}


def sync_series(data, key, conf, seasons, today, report):
    gid, label, kind, alternative = SERIES[key]
    imdb = conf["imdb"]
    have = {(t["season"], t["number"]) for _, _, _, e in entries(data)
            for t in [e.get("traktEpisode") or {}] if t.get("show") == conf["show"]}
    have |= {(int(a), int(b)) for _, _, g, e in entries(data) if g["kind"] == kind
             for m in [re.match(r"S(\d+)E(\d+)", e["title"])] if m for a, b in [m.groups()]}
    by_node = {n["id"]: n for n in nodes(data)}
    added, unplaced, placeholder = 0, {}, []
    for se in seasons:
        sn = se["number"]
        if sn == 0:
            continue
        new = [ep for ep in se.get("episodes", []) if (sn, ep["number"]) not in have
               and (ep.get("first_aired") or "")[:10] and ep["first_aired"][:10] <= today]
        if not new:
            continue
        node = by_node.get(conf.get("seasons", {}).get(str(sn)) or "")
        if not node:
            unplaced[sn] = len(new)
            continue
        group = next((g for g in node["groups"] if g["id"] == gid), None)
        if group is None or group["kind"] != kind:
            placeholder = []
            if group is not None:  # the "coming soon" placeholder gives way to the episodes
                node["groups"].remove(group)
                placeholder = [e["id"] for e in group["episodes"]]
            group = {"id": gid, "label": label, "kind": kind, "canonPath": False, "isAlternative": alternative,
                     "defaultOpen": False, "rating": None, "notes": [], "episodes": []}
            node["groups"].append(group)
        for ep in new:
            title = (ep.get("title") or "").upper() if kind == "netflix" else ep.get("title") or ""
            path = f"/detail/series/{imdb}/{imdb}%3A{sn}%3A{ep['number']}"
            head = f"S{sn}E{ep['number']}"
            group["episodes"].append({
                "title": f"{head} - {short(title, 3)}" if title else head, "fullTitle": title or head,
                "rating": None, "tierColor": None, "pace": None, "paceNumber": None, "anime": None, "chapters": None,
                "meta": f"{'Netflix' if kind == 'netflix' else 'THE ONE PIECE'} {head}", "description": None,
                "links": {**NO_LINKS, "stremio": f"https://web.stremio.com/#{path}"},
                "canon": False, "id": f"{gid}:{path}", "notes": [], "released": ep["first_aired"][:10],
            })
        for old_id in placeholder:  # keep its watched mark
            data["meta"].setdefault("idAliases", {})[old_id] = group["episodes"][0]["id"]
        placeholder = []
        added += len(new)
        report.append(f"{label}: added season {sn} episodes {new[0]['number']}–{new[-1]['number']} to {node['title']}"
                      " (check where they belong: the script puts a whole season in one arc)")
    for sn, k in unplaced.items():
        report.append(f"{label}: season {sn} has {k} new episodes but no arc in scripts/new-episodes.json, so none were added")
    return added


def main():
    data = json.load(open(DATA, encoding="utf-8"))
    places = json.load(open(PLACES, encoding="utf-8"))
    today = datetime.date.today().isoformat()
    report, added = [], 0

    try:
        html = get("https://onepace.net/en/watch", {"User-Agent": "Mozilla/5.0"}, raw=True).replace('\\"', '"')
        added += sync_onepace(data, onepace_releases(html), report)
    except Exception as exc:
        print(f"  One Pace skipped: {exc}", file=sys.stderr)

    cid = client_id()
    if cid:
        try:
            added += sync_anime(data, trakt_seasons(cid, "one-piece"), today, report)
        except Exception as exc:
            print(f"  original anime skipped: {exc}", file=sys.stderr)
        for key, conf in places.items():
            if key.startswith("_"):
                continue
            try:
                added += sync_series(data, key, conf, trakt_seasons(cid, conf["show"]), today, report)
            except Exception as exc:
                print(f"  {key} skipped: {exc}", file=sys.stderr)

    if added:
        with open(DATA, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
    text = "\n".join(f"- {r}" for r in report) or "- Nothing new."
    print(f"new episodes: {added}\n{text}")
    if os.environ.get("NEW_EPISODES_REPORT"):
        with open(os.environ["NEW_EPISODES_REPORT"], "w", encoding="utf-8") as f:
            f.write(text + "\n")


if __name__ == "__main__":
    main()
