#!/usr/bin/env python3
"""The guide as a Stremio / AIOStreams addon: plain JSON files in public/stremio/.

One series, "One Pace Viewing Guide": a season per saga and the main route's episodes in the
guide's order, with the default versions (lib/versions.ts). The addon has no videos of its
own: episodes keep the ids of the One Pace addons ("RO_1") and of the original anime
("tt0388629:10:1"), so the addons you have installed find the streams, and an episode watched
here is the same episode there.

  * Films and film-like specials are a second list, in watch order: addons only find a film's
    streams when it is opened as a film. The episode before each one says when to watch it.
  * G-8 and Brook's Struggle use the original episodes: the paced cuts are in no addon.
  * An entry covering several anime episodes ("Z's Ambition (Eps 575-578)") becomes one video each.
  * Alternative versions, unreleased entries and entries no addon has are left out.

Runs on every build. It needs Cinemeta and the One Pace addon (episode ids, pictures); if one
cannot be reached, or its numbering no longer fits the guide's links, the files already published
on the site are kept. The build fails if those cannot be fetched either, so a deploy never drops
the addon.

Usage:  python3 -I scripts/build_stremio_addon.py
"""
import datetime
import html
import itertools
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "src", "data", "data.json")
VERSIONS = os.path.join(ROOT, "src", "lib", "versions.ts")
OUT = os.path.join(ROOT, "public", "stremio")
SITE = "https://ang3lo-azevedo.github.io/one-pace-viewing-guide"

META_ID = "opguide"
ANIME = "tt0388629"
CINEMETA = "https://v3-cinemeta.strem.io/meta/series/%s.json"
ONE_PACE = "https://onepace.e6ip.com/meta/series/%s.json"
# Other series the guide's episodes come from, for their pictures and texts.
SERIES = [CINEMETA % ANIME, CINEMETA % "tt11737520", CINEMETA % "tt33992229"] + [
    ONE_PACE % i for i in ("pp_onepacee", "pp_onipace", "pp_KUMA_SHAVED")
]
FILES = ["manifest.json", "catalog/series/opguide.json", "catalog/movie/opguide-films.json", f"meta/series/{META_ID}.json"]
# Anime episodes Cinemeta does not list: 590 is a crossover with Toriko and Dragon Ball Z.
NOT_IN_CINEMETA = {590}
# Versions no addon has: use the other one.
VERSION_OVERRIDES = {"g8": "original", "boatpiece": "original"}
# Season posters: the One Pace addon has one per arc, so each saga shows its main arc's.
SAGA_ARCS = {
    "East Blue Saga": "Romance Dawn",
    "Alabasta Saga": "Alabasta",
    "Sky Island Saga": "Skypiea",
    "Water 7 Saga": "Water Seven",
    "Thriller Bark Saga": "Thriller Bark",
    "Summit War Saga": "Marineford",
    "Fish-Man Island Saga": "Fishman Island",
    "Dressrosa Saga": "Dressrosa",
    "Whole Cake Island Saga": "Whole Cake Island",
    "Wano Country Saga": "Wano",
    "Final Saga": "Egghead",
}


class AddonError(Exception):
    pass


def get(url):
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except Exception:
            if attempt == 2:
                raise
            time.sleep(2 * (attempt + 1))


def write(files):
    for path, body in files.items():
        full = os.path.join(OUT, path)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "w", encoding="utf-8") as f:
            json.dump(body, f, ensure_ascii=False, separators=(",", ":"))


def default_versions():
    source = open(VERSIONS, encoding="utf-8").read()
    picks = dict(re.findall(r"key: '(\w+)',.*?default: '([\w-]+)'", source, re.S))
    if not picks.keys() >= {"g8", "boatpiece", "fishman", "wano", "egghead"}:
        raise AddonError("could not read the default versions from lib/versions.ts")
    return {**picks, **VERSION_OVERRIDES}


def is_alternative(item, picks):
    if item.get("version"):
        key, values = item["version"].split(":")
        return picks[key] not in values.split("|")
    return item["isAlternative"]


def main_route(data, picks):
    """(saga, node, group, episode) in watch order: a section placed inside another one
    comes right after the episode it follows (displayIndex in lib/guide.ts)."""
    for saga in data["sagas"]:
        for node in saga["nodes"]:
            if is_alternative(node, picks):
                continue
            ids = {e["id"] for g in node["groups"] for e in g["episodes"]}
            top, inline = [], {}
            for g in node["groups"]:
                after = g.get("afterEpisode")
                (inline.setdefault(after, []) if after in ids else top).append(g)

            def visit(group):
                for e in group["episodes"]:
                    # A node that is a version takes its groups with it.
                    if not is_alternative({**group, "isAlternative": group["isAlternative"] and not node.get("version")}, picks):
                        yield saga, node, group, e
                    for child in inline.get(e["id"], []):
                        yield from visit(child)

            for g in top:
                yield from visit(g)


def anime_numbers(text):
    out = []
    for part in re.sub(r"\[[^\]]*\]", "", text or "").replace("–", "-").replace("—", "-").split(","):
        m = re.fullmatch(r"\s*(\d+)(?:\s*-\s*(\d+))?\s*", part)
        if m:
            out += range(int(m[1]), int(m[2] or m[1]) + 1)
    return out


def plain(text):
    text = re.sub(r"<[^>]+>", " ", text or "")
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text).replace("**", "")
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def title_of(ep, known):
    label, _, subtitle = re.sub(r"^Episode 0*(\d+) \(S\d+E\d+\)", r"Episode \1", ep["title"]).partition(" - ")
    if ep.get("traktMovie"):
        return f"{label} - {subtitle}" if re.fullmatch(r"TV Special \d+", label) else label
    full = re.sub(r"^Episode 0*(\d+) \(S\d+E\d+\)", r"Episode \1", plain(ep.get("fullTitle")))
    if full and full != ep["title"] and full.strip(". …"):
        subtitle = full.split(" - ", 1)[1] if full.startswith(label + " - ") else full
    if not subtitle.strip(". …"):
        subtitle = (known or {}).get("title") or (known or {}).get("name") or ""
    letters = lambda t: re.sub(r"\W+", "", t).lower()
    if not subtitle or letters(subtitle) in letters(label):
        return label
    return subtitle if subtitle.startswith(label) else f"{label} - {subtitle}"


def build():
    data = json.load(open(DATA, encoding="utf-8"))
    with ThreadPoolExecutor(6) as pool:
        metas = [r["meta"] for r in pool.map(get, SERIES)]
    known = {v["id"]: v for m in metas for v in m["videos"]}
    anime = sorted(
        (v for v in metas[0]["videos"] if v["season"] > 0),
        key=lambda v: (v["season"], v.get("episode") or v["number"]),
    )
    numbered = (n for n in itertools.count(1) if n not in NOT_IN_CINEMETA)
    anime_id = {n: v["id"] for n, v in zip(numbered, anime)}
    for e in (e for s in data["sagas"] for n in s["nodes"] for g in n["groups"] for e in g["episodes"]):
        link = urllib.parse.unquote(e["links"].get("stremio") or "").rsplit("/", 1)[-1]
        first = anime_numbers((e.get("anime") or "").split(",")[0])
        if link.startswith(ANIME + ":") and first and anime_id.get(first[0]) != link:
            raise AddonError(f"{e['title']!r} links to {link}, but anime episode {first[0]} is {anime_id.get(first[0])}")

    arc_posters = {s["name"]: s.get("poster") for s in metas[3].get("seasons") or []}

    today = datetime.date.today().isoformat()
    videos, films, seen, left_out = [], [], set(), []
    seasons = []
    for saga, node, group, ep in main_route(data, default_versions()):
        if group["kind"] == "upcoming" or (ep.get("released") or "") > today:
            continue
        link = urllib.parse.unquote(ep["links"].get("stremio") or "")
        in_addon = (ep.get("stremioAddons") or {}).get("e6ip")
        path = in_addon or (link.split("/detail/", 1)[1] if "/detail/" in link else "")
        numbers = anime_numbers(ep.get("anime"))
        original = group["kind"] in ("filler", "special", "original", "funpace") and not ep.get("clip")
        if original and numbers and (not path or f"/{ANIME}:" in path):
            ids = [anime_id[n] for n in numbers if n in anime_id]
        else:
            ids = [path.rsplit("/", 1)[1]] if path.count("/") >= 1 else []
        if path.startswith("series/tt") and path.count("/") == 1:  # a special linked as a show
            ids = [(ep.get("traktMovie") or {}).get("imdb")]
        ids = [i for i in ids if i and i not in seen]
        if ids and re.fullmatch(r"tt\d+", ids[0]):
            seen.add(ids[0])
            before = videos[-1]
            inside = bool(group.get("afterEpisode"))
            name = title_of(ep, None)
            before["overview"] += f"\n{'During this episode' if inside else 'Next in the guide'}: {name}, in the guide's film list."
            text = [f"Watch {'during' if inside else 'after'} \"{before['title']}\"", *map(plain, ep.get("notes") or []), plain(ep.get("description"))]
            film = {
                "id": ids[0],
                "type": "movie",
                "name": name,
                "poster": f"https://images.metahub.space/poster/medium/{ids[0]}/img",
                "background": f"https://images.metahub.space/background/medium/{ids[0]}/img",
                "description": "\n".join(t for t in text if t),
            }
            if ep.get("released"):
                film["releaseInfo"] = ep["released"][:4]
            if ep.get("rating"):
                film["imdbRating"] = str(ep["rating"])
            films.append(film)
            continue
        if not ids:
            left_out.append(ep["title"])
            continue
        if not seasons or seasons[-1]["name"] != saga["title"]:
            seasons.append({"season": len(seasons) + 1, "name": saga["title"]})
            poster = arc_posters.get(SAGA_ARCS.get(saga["title"]))
            if poster:
                seasons[-1]["poster"] = poster
            else:
                print(f"::warning::Stremio addon: no poster for {saga['title']}")
            number = 0
        for vid in ids:
            seen.add(vid)
            number += 1
            info = known.get(vid) or {}
            title = title_of(ep, info)
            if len(ids) > 1:
                title = f"Episode {numbers[ids.index(vid)]} - {info.get('title') or info.get('name')}"
            facts = [node["title"]]
            if ep.get("chapters"):
                facts.append(f"Ch. {ep['chapters']}")
            if ep.get("anime"):
                facts.append(f"Anime {ep['anime']}")
            text = [" • ".join(facts), *map(plain, ep.get("notes") or [])]
            text.append(plain(ep.get("description")) or plain(info.get("overview") or info.get("description")))
            released = ep.get("released") if len(ids) == 1 else None
            released = released or (info.get("released") or info.get("firstAired") or "1999-10-20")[:10]
            video = {
                "id": vid,
                "title": title,
                "season": len(seasons),
                "episode": number,
                "released": f"{released}T00:00:00.000Z",
                "overview": "\n".join(t for t in text if t),
            }
            image = info.get("thumbnail")
            if image:
                video["thumbnail"] = image
            if ep.get("rating"):
                video["rating"] = ep["rating"]
            if ep.get("runtime") and len(ids) == 1:
                video["runtime"] = f"{ep['runtime']} min"
            if group["kind"] == "filler":
                video["filler"] = True
            videos.append(video)

    preview = {
        "id": META_ID,
        "type": "series",
        "name": "One Pace Viewing Guide",
        "poster": metas[3].get("poster") or f"https://images.metahub.space/poster/medium/{ANIME}/img",
        "posterShape": "poster",
        "background": f"https://images.metahub.space/background/medium/{ANIME}/img",
        "genres": ["Animation", "Action", "Adventure"],
        "description": "One Piece in the best order: One Pace, the specials, Live Action and the filler "
        "worth watching, saga by saga. The films are in their own list.",
    }
    meta = {
        **preview,
        "releaseInfo": "1999-",
        "website": SITE + "/",
        "seasons": seasons,
        "videos": videos,
    }
    manifest = {
        "id": "io.github.ang3lo-azevedo.one-pace-viewing-guide",
        "version": "1.1.0",
        "name": "One Pace Viewing Guide",
        "description": "The One Pace viewing guide as one series, in watch order. It has no videos itself: "
        "install a One Pace addon and your usual addons for the streams.",
        "logo": SITE + "/icon-512.png",
        "types": ["series", "movie"],
        "resources": ["catalog", {"name": "meta", "types": ["series"], "idPrefixes": [META_ID]}],
        "idPrefixes": [META_ID],
        "catalogs": [
            {"type": "series", "id": "opguide", "name": "One Pace Viewing Guide"},
            {"type": "movie", "id": "opguide-films", "name": "One Pace Viewing Guide Films"},
        ],
    }
    if len(videos) < 500 or len(seasons) != len(data["sagas"]):
        raise AddonError(f"only {len(videos)} episodes in {len(seasons)} seasons")
    write(dict(zip(FILES, (manifest, {"metas": [preview]}, {"metas": films}, {"meta": meta}))))
    print(f"Stremio addon: {len(videos)} episodes in {len(seasons)} seasons, {len(films)} films; left out: {', '.join(left_out) or 'none'}")


def main():
    try:
        build()
    except (AddonError, OSError, ValueError) as exc:
        # Shown as a warning on the GitHub Actions run.
        print(f"::warning::Stremio addon: {exc}; keeping the published files")
        try:
            write({path: get(f"{SITE}/stremio/{path}") for path in FILES})
        except (OSError, ValueError) as again:
            sys.exit(f"Stremio addon: could not get the published files either ({again})")


if __name__ == "__main__":
    main()
