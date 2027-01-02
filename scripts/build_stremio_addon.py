#!/usr/bin/env python3
"""Every episode the Stremio / AIOStreams addon can list: public/stremio/source.json, and what
each is on Trakt: public/stremio/trakt.json, for tools that sync the addon's episodes.

The addon shows the guide as one series, "One Pace Viewing Guide", plus a list of its films.
This script resolves each entry of the guide to the videos it plays as; src/lib/addon.ts picks
and orders them, with the default preferences (scripts/build_addon_files.ts, the files on the
site) or with yours (worker/).

The addon has no videos of its own: episodes keep the ids of the One Pace addons ("RO_1") and
of the original anime ("tt0388629:10:1"), so the addons you have installed find the streams,
and an episode watched here is the same episode there.

  * The Fun Pace cuts of G-8 and Brook's Struggle come from the Fun Pace addon, whose other
    episodes are in trakt.json too.
  * An entry covering several anime episodes ("Z's Ambition (Eps 575-578)") becomes one video each.
  * Films and film-like specials are marked as films: addons only find a film's streams when it
    is opened as a film.
  * Unreleased entries and entries no addon has are left out.

Runs on every build. It needs Cinemeta and the One Pace addon (episode ids, pictures); if one
cannot be reached, or its numbering no longer fits the guide's links, the file already published
on the site is kept. The build fails if that cannot be fetched either, so a deploy never drops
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
OUT = os.path.join(ROOT, "public", "stremio")
SITE = "https://ang3lo-azevedo.github.io/one-pace-viewing-guide"

ANIME = "tt0388629"
CINEMETA = "https://v3-cinemeta.strem.io/meta/series/%s.json"
# Its episodes are in the anime's own order. Cinemeta's pictures are often gone, these are not.
TVMAZE = "https://api.tvmaze.com/shows/1505/episodes"
ONE_PACE = "https://onepace.e6ip.com/meta/series/%s.json"
FUN_PACE = "https://ang3lo-azevedo.github.io/fun-pace-addon"
# Other series the guide's episodes come from, for their pictures and texts.
SERIES = [CINEMETA % ANIME, CINEMETA % "tt11737520", CINEMETA % "tt33992229"] + [
    ONE_PACE % i for i in ("pp_onepacee", "pp_onipace", "pp_KUMA_SHAVED")
] + [f"{FUN_PACE}/meta/series/funpace.json"]
# Anime episodes Cinemeta does not list: 590 is a crossover with Toriko and Dragon Ball Z.
NOT_IN_CINEMETA = {590}
# Season posters come from the One Pace addon, which names some arcs differently and has some
# apart. With a season per saga, each saga shows its main arc's.
# Those of the cover stories were removed from it on 2026-12-31, so they come from the version before.
POSTERS = "https://cdn.jsdelivr.net/gh/6ip/onepace-assets-prm@b10acc2fdd/public/poster-s/poster-s_%s.jpg"
SEASON_NAMES = {"G8": "G-8"}
ARC_NAMES = {"Fish-Man Island": "Fishman Island", "Wano Country": "Wano"}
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
ARC_POSTERS = {
    "The Adventures of Buggy's Crew": POSTERS % "BUGGY",
    "Diary of Koby-Meppo": POSTERS % "KOBY",
    "The Adventures of the Straw Hats": POSTERS % "STRAW",
    "G-8": "https://raw.githubusercontent.com/ang3lo-azevedo/AIOStreams-config/main/anime-edits/posters/seasons/funpace/marine_base_g_8.jpg",
    "Elbaph": "https://media.trakt.tv/seasons/518642/medium/poster.webp",
}
# The posters of an arc for a version you can pick (src/lib/versions.ts), where that is another
# release. The saga whose main arc it is gets it too. Made by AIOStreams-config's scripts/edit_posters.py.
OWN_POSTERS = "https://raw.githubusercontent.com/ang3lo-azevedo/AIOStreams-config/main/anime-edits/posters/seasons/opguide/%s.jpg"
EDIT_POSTERS = "https://cdn.jsdelivr.net/gh/6ip/onepace-assets-prm@main/public/poster_%s.jpg"
VERSION_POSTERS = {
    "Return to Sabaody": {"fishman:log": OWN_POSTERS % "fish_man_island_log"},
    "Fish-Man Island": {"fishman:log": OWN_POSTERS % "fish_man_island_log"},
    "G-8": {"g8:original": OWN_POSTERS % "g8_original"},
    "The Adventures of the Straw Hats": {"adventures:original": OWN_POSTERS % "straw_hats_original"},
    "Wano Country": {"wano:paced": EDIT_POSTERS % "onig"},
    "Egghead": {"egghead:kuma": EDIT_POSTERS % "shaved"},
}

# The specials and filler outside the arcs, by their id in the guide. Films have their own poster.
METAHUB = "https://images.metahub.space/%s/medium/%s/img"
EXTRA_POSTERS = {
    "filler-post-alabasta-crew": OWN_POSTERS % "post_alabasta",
    "Straw Hat Theatre": OWN_POSTERS % "straw_hat_theatre",
    "Wapol's Omnivorous Hurrah": OWN_POSTERS % "wapols_hurrah",
    "filler-episode-384-boat-piece": "https://raw.githubusercontent.com/ang3lo-azevedo/AIOStreams-config/main/anime-edits/posters/seasons/funpace/brooks_struggle.jpg",
    "special-strong-world-episode-0": OWN_POSTERS % "strong_world_episode_0",
    "special-strong-world-episode-0-alternative": OWN_POSTERS % "strong_world_episode_0",
    "special-fan-letter": POSTERS % "Fan_Letter",
    "filler-z-s-ambition": OWN_POSTERS % "zs_ambition",
    "special-romance-dawn-v2": OWN_POSTERS % "romance_dawn_v2",
    "special-uta-s-past": OWN_POSTERS % "utas_past",
}
EXTRA_VERSION_POSTERS = {"filler-episode-384-boat-piece": {"boatpiece:original": OWN_POSTERS % "brooks_struggle_original"}}
# Films among the episodes: an id of their own, as addons look for an episode under a film's. See worker/films.ts.
FILM = "opfilm_"

# The ids of the Trakt shows the guide uses, for trakt.json.
TRAKT_SHOWS = {
    "one-pace": {"tmdb": "323243"},
    "one-piece": {"imdb": ANIME, "tmdb": "37854"},
    "one-piece-2023": {"imdb": "tt11737520", "tmdb": "111110"},
    "one-piece-log-fish-man-island-saga": {"imdb": "tt33992229", "tmdb": "334601"},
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


def write(name, content):
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
        json.dump(content, f, ensure_ascii=False, separators=(",", ":"))


def on_trakt(ep, ids, numbers):
    """For each video, its Trakt episodes as [show, season, number], or its film's IMDb id."""
    if ep.get("traktMovie"):
        return {ids[0]: ep["traktMovie"].get("imdb")} if ep["traktMovie"].get("imdb") else {}
    if ep.get("traktEpisode"):
        t = ep["traktEpisode"]
        return {ids[0]: [[t.get("show", "one-pace"), t["season"], t["number"]]]}
    anime = [["one-piece", season, number] for season, number, _ in ep.get("traktAnime") or []]
    if not anime:
        return {}
    if len(ids) == 1:
        return {ids[0]: anime}
    return {i: [a] for i, n in zip(ids, numbers) for a in anime if a[2] == n}


def anime_numbers(text):
    out = []
    for part in re.sub(r"\[[^\]]*\]", "", text or "").replace("–", "-").replace("—", "-").split(","):
        m = re.fullmatch(r"\s*(\d+)(?:\s*-\s*(\d+))?\s*", part)
        if m:
            out += range(int(m[1]), int(m[2] or m[1]) + 1)
    return out


def season_name(title):
    """"Special: Uta's Past" -> "Uta's Past", "One Piece Movie 12: Film Z" -> "Movie 12: Film Z"."""
    title = re.sub(r"^(?:(?:One Pace )?Special|Filler|TV Special \d+): ", "", title)
    return re.sub(r"^One Piece (?=Movie \d)", "", re.sub(r" \((?!Episode)[^()]*\)$", "", title))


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
        stills = pool.submit(get, TVMAZE)
        metas = [r["meta"] for r in pool.map(get, SERIES)]
        stills = [(e["image"] or {}).get("original") for e in stills.result()]
    known = {v["id"]: v for m in metas for v in m["videos"]}
    anime = sorted(
        (v for v in metas[0]["videos"] if v["season"] > 0),
        key=lambda v: (v["season"], v.get("episode") or v["number"]),
    )
    numbered = (n for n in itertools.count(1) if n not in NOT_IN_CINEMETA)
    anime_id = {n: v["id"] for n, v in zip(numbered, anime)}
    for n, vid in anime_id.items():
        if n <= len(stills) and stills[n - 1]:
            known[vid] = {**known[vid], "thumbnail": stills[n - 1]}
    for e in (e for s in data["sagas"] for n in s["nodes"] for g in n["groups"] for e in g["episodes"]):
        link = urllib.parse.unquote(e["links"].get("stremio") or "").rsplit("/", 1)[-1]
        first = anime_numbers((e.get("anime") or "").split(",")[0])
        if link.startswith(ANIME + ":") and first and anime_id.get(first[0]) != link:
            raise AddonError(f"{e['title']!r} links to {link}, but anime episode {first[0]} is {anime_id.get(first[0])}")

    arc_posters = {s["name"]: s.get("poster") for s in metas[3].get("seasons") or []}

    today = datetime.date.today().isoformat()
    left_out, count, trakt = [], 0, {}

    def resolve(node, group, ep):
        """The entry as {"videos": [...]} or {"film": {...}}, or None when no addon has it."""
        if group["kind"] == "upcoming" or (ep.get("released") or "") > today:
            return None
        link = urllib.parse.unquote(ep["links"].get("stremio") or "")
        in_addon = (ep.get("stremioAddons") or {}).get("e6ip")
        path = in_addon or (link.split("/detail/", 1)[1] if "/detail/" in link else "")
        numbers = anime_numbers(ep.get("anime"))
        original = group["kind"] in ("filler", "special", "original", "funpace") and not ep.get("clip")
        if original and numbers and (not path or f"/{ANIME}:" in path):
            numbers = [n for n in numbers if n in anime_id]
            ids = [anime_id[n] for n in numbers]
        else:
            ids = [path.rsplit("/", 1)[1]] if path.count("/") >= 1 else []
        if path.startswith("series/tt") and path.count("/") == 1:  # a special linked as a show
            ids = [i for i in [(ep.get("traktMovie") or {}).get("imdb")] if i]
        if not ids:
            left_out.append(ep["title"])
            return None
        notes = [n for n in map(plain, ep.get("notes") or []) if n]
        ratings = {k: ep[f] for k, f in (("rating", "rating"), ("trakt", "traktRating")) if ep.get(f)}
        if re.fullmatch(r"tt\d+", ids[0]):
            film = {"id": ids[0], "name": title_of(ep, None), "notes": notes, "text": plain(ep.get("description")), **ratings}
            if ep.get("released"):
                film["year"] = ep["released"][:4]
                film["released"] = ep["released"]
            if ep.get("runtime"):
                film["runtime"] = ep["runtime"]
            trakt[FILM + ids[0]] = ids[0]
            return {"film": film}
        for vid, found in on_trakt(ep, ids, numbers).items():
            if trakt.setdefault(vid, found) != found:
                raise AddonError(f"{vid} is both {trakt[vid]} and {found} on Trakt")
        videos = []
        for i, vid in enumerate(ids):
            info = known.get(vid) or {}
            title, label = title_of(ep, info), title_of(ep, None).partition(" - ")[0]
            if len(ids) > 1:
                label = f"Episode {numbers[i]}"
                title = f"{label} - {info.get('title') or info.get('name')}"
            facts = [node["title"]]
            if ep.get("chapters"):
                facts.append(f"Ch. {ep['chapters']}")
            if ep.get("anime"):
                facts.append(f"Anime {ep['anime']}")
            released = ep.get("released") if len(ids) == 1 else None
            video = {
                "id": vid,
                "title": title,
                "label": label,
                "released": released or (info.get("released") or info.get("firstAired") or "1999-10-20")[:10],
                "facts": " • ".join(facts),
                "notes": notes,
                "text": plain(ep.get("description")) or plain(info.get("overview") or info.get("description")),
                **ratings,
            }
            if info.get("thumbnail"):
                video["thumbnail"] = info["thumbnail"]
            if ep.get("runtime") and len(ids) == 1:
                video["runtime"] = ep["runtime"]
            if group["kind"] in ("filler", "funpace"):
                video["filler"] = True
            videos.append(video)
        return {"videos": videos}

    sagas, season, latest, used = [], 0, 0, set()
    for saga in data["sagas"]:
        nodes = []
        for node in saga["nodes"]:
            groups = []
            for group in node["groups"]:
                version = group.get("version") or node.get("version")
                # Alternatives you cannot pick.
                if group["isAlternative"] and not version:
                    continue
                entries = []
                for ep in group["episodes"]:
                    entry = {"id": ep["id"], **(resolve(node, group, ep) or {})}
                    count += len(entry.get("videos", []))
                    if ep["canon"]:
                        entry["canon"] = True
                    if ep.get("nonCanon"):
                        entry["nonCanon"] = True
                    entries.append(entry)
                keep = {k: group[k] for k in ("id", "kind", "version", "setting", "afterEpisode") if group.get(k)}
                groups.append({**keep, "entries": entries})
            out = {"id": node["id"], "type": node["type"], "title": node["title"]}
            if node.get("version"):
                out["version"] = node["version"]
            # What the site has apart from the arcs is a season too, so the numbers are not Trakt's. One you
            # did not pick or no addon has yet keeps its number, so that the others stay the same.
            if node["type"] != "upcoming":
                out["season"] = season = season + 1
            if node["type"] not in ("arc", "upcoming"):
                name = out["title"] = season_name(node["title"])
                film = next((e["film"]["id"] for g in groups for e in g["entries"] if e.get("film")), None)
                found = any(e.get("videos") for g in groups for e in g["entries"])
                out["poster"] = METAHUB % ("poster", film) if film else EXTRA_POSTERS.get(node["id"]) or EXTRA_POSTERS.get(name)
                if not out["poster"]:
                    if found:
                        print(f"::warning::Stremio addon: no poster for {name}")
                    del out["poster"]
                if node["id"] in EXTRA_VERSION_POSTERS:
                    out["posters"] = EXTRA_VERSION_POSTERS[node["id"]]
            if node["type"] == "arc":
                number = (node.get("traktSeason") or {}).get("number")
                if number:
                    if number != latest + 1:
                        raise AddonError(f"{node['title']} is season {number} on Trakt, after season {latest}")
                    out["trakt"] = latest = number
                name = re.sub(r" Arc$", "", node["title"])
                name = SEASON_NAMES.get(name, name)
                out["title"] = name
                out["poster"] = ARC_POSTERS.get(name) or arc_posters.get(ARC_NAMES.get(name, name))
                if not out["poster"]:
                    print(f"::warning::Stremio addon: no poster for {name}")
                    del out["poster"]
                if name in VERSION_POSTERS:
                    out["posters"] = VERSION_POSTERS[name]
                    used.add(name)
            nodes.append({**out, "groups": groups})
        poster = arc_posters.get(SAGA_ARCS.get(saga["title"]))
        if not poster:
            print(f"::warning::Stremio addon: no poster for {saga['title']}")
        main = next((n for n in nodes if n.get("posters") and n.get("poster") == poster), {})
        posters = {"posters": main["posters"]} if main else {}
        sagas.append({"id": saga["id"], "title": saga["title"], **({"poster": poster} if poster else {}), **posters, "nodes": nodes})
    if used != set(VERSION_POSTERS):
        print(f"::warning::Stremio addon: no arc for the posters of {', '.join(set(VERSION_POSTERS) - used)}")

    for vid, found in get(f"{FUN_PACE}/trakt.json")["videos"].items():
        trakt.setdefault(vid, found)
    if count < 500:
        raise AddonError(f"only {count} episodes")
    write("trakt.json", {"shows": TRAKT_SHOWS, "videos": trakt})
    # arcPosters: workers deployed before 1.3.0 read it.
    write("source.json", {"poster": "https://raw.githubusercontent.com/ang3lo-azevedo/AIOStreams-config/main/anime-edits/posters/opguide.jpg", "arcPosters": {}, "sagas": sagas})
    print(f"Stremio addon: {count} episodes resolved; left out: {', '.join(left_out) or 'none'}")


def main():
    try:
        build()
    except (AddonError, OSError, ValueError) as exc:
        # Shown as a warning on the GitHub Actions run.
        print(f"::warning::Stremio addon: {exc}; keeping the published list")
        try:
            for name in ("source.json", "trakt.json"):
                write(name, get(f"{SITE}/stremio/{name}"))
        except (OSError, ValueError) as again:
            sys.exit(f"Stremio addon: could not get the published list either ({again})")


if __name__ == "__main__":
    main()
