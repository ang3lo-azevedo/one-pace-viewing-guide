import raw from '../data/data.json';
import type { Episode, GuideData, Group, GuideNode, Saga, Tier } from '../types';
import { readVersions, versionSet, type Versions } from './versions';

export const guide = raw as unknown as GuideData;
export const tiers: Tier[] = guide.meta.tiers;

// Stable unique keys (node ids can repeat, e.g. two "One Pace Special" entries).
guide.sagas.forEach((saga, si) =>
  saga.nodes.forEach((node, ni) => {
    node.uid = `${si}.${ni}`;
    node.groups.forEach((group, gi) => (group.uid = `${si}.${ni}.${gi}`));
  }),
);

// Interchangeable versions (Preferences, see versions.ts): the picked one is the main route, the
// others become optional alternatives. Applied once at load; changing one reloads the page.
export const versionChoice: Versions = (() => {
  try {
    return readVersions(JSON.parse(localStorage.getItem('op-prefs-v1') ?? '{}'));
  } catch {
    return readVersions({});
  }
})();
// A section can belong to several picks: "adventures:onepace|both".
const isAltVersion = (version: string) => {
  const [set, values] = version.split(':');
  // Hybrid Fish-Man Island uses One Piece Log except for Log 21, which is swapped out below.
  const pick = set === 'fishman' && versionChoice[set] === 'hybrid' ? 'log' : versionChoice[set];
  return !values.split('|').includes(pick);
};
const altLabel = (label: string, alt: boolean) => {
  const base = label.replace(/\s*\(Alternative\)\s*$/i, '');
  return alt ? `${base} (Alternative)` : base;
};
for (const saga of guide.sagas)
  for (const node of saga.nodes) {
    // A whole node can be a version (Strong World after Thriller Bark or after Post-War).
    if (node.version) {
      const alt = isAltVersion(node.version);
      node.isAlternative = alt;
      node.title = altLabel(node.title, alt);
      for (const group of node.groups) {
        group.isAlternative = alt;
        group.label = altLabel(group.label, alt);
        group.defaultOpen = !alt;
      }
    }
    for (const group of node.groups) {
      if (!group.version) continue;
      const alt = isAltVersion(group.version);
      group.isAlternative = alt;
      if (!group.afterEpisode) {
        group.label = altLabel(group.label, alt);
        group.defaultOpen = !alt;
      }
      // Sets like Fish-Man Island are canon whichever version you watch.
      if (versionSet.get(group.version.split(':')[0])?.canon) for (const ep of group.episodes) ep.canon = !alt;
    }
  }
// Hybrid Fish-Man Island: swap the rushed Log 21 finale (Ch. 650–653) for One Pace FMI 23–24.
if (versionChoice.fishman === 'hybrid')
  for (const saga of guide.sagas)
    for (const node of saga.nodes) {
      if (node.id !== 'fish-man-island-arc') continue;
      const logGroup = node.groups.find((g) => g.id === 'one-piece-log');
      const paceGroup = node.groups.find((g) => g.id === 'one-pace-alternative' && !g.afterEpisode);
      if (!logGroup || !paceGroup) continue;
      const log21 = logGroup.episodes.filter((e) => e.id.endsWith('%3A21'));
      const fmiFinale = paceGroup.episodes.filter(
        (e) => e.id === 'one-pace-alternative:fishman-island-23' || e.id === 'one-pace-alternative:fishman-island-24',
      );
      if (!log21.length || !fmiFinale.length) continue;
      logGroup.episodes = logGroup.episodes.filter((e) => !log21.includes(e));
      logGroup.label = 'One Piece Log (04–20)';
      for (const ep of log21) ep.canon = false;
      paceGroup.episodes = paceGroup.episodes.filter((e) => !fmiFinale.includes(e));
      paceGroup.label = 'One Pace - Fish-Man Island (01–22) (Alternative)';
      for (const ep of fmiFinale) ep.canon = true;
      node.groups.push(
        {
          id: 'one-pace-fmi-finale',
          uid: `${paceGroup.uid}.finale`,
          label: 'One Pace - Fish-Man Island (23–24)',
          kind: 'onepace',
          canonPath: true,
          isAlternative: false,
          defaultOpen: true,
          rating: fmiFinale.some((e) => e.traktRating != null)
            ? Math.round((fmiFinale.reduce((s, e) => s + (e.traktRating ?? 0), 0) / fmiFinale.filter((e) => e.traktRating != null).length) * 10) / 10
            : null,
          notes: ['Replaces the rushed Log 21 finale (exact handoff: Ch. 649 → 650).'],
          episodes: fmiFinale,
          version: 'fishman:onepace',
        },
        {
          id: 'one-piece-log-21',
          uid: `${logGroup.uid}.21`,
          label: 'One Piece Log (21) (Alternative)',
          kind: 'log',
          canonPath: false,
          isAlternative: true,
          defaultOpen: false,
          rating: log21[0].traktRating ?? null,
          notes: ['Skipped in hybrid mode: this finale rushes Ch. 650–653. Watch One Pace Fish-Man Island 23–24 above instead.'],
          episodes: log21,
          version: 'fishman:log',
        },
      );
    }
// The picked version comes first in its arc (stable, so everything else keeps its order).
for (const saga of guide.sagas)
  for (const node of saga.nodes) {
    if (!node.groups.some((g) => g.version)) continue;
    const late = (g: Group) => (g.version && g.isAlternative && !g.afterEpisode ? 1 : 0);
    node.groups = node.groups.map((g, i) => ({ g, i })).sort((x, y) => late(x.g) - late(y.g) || x.i - y.i).map((x) => x.g);
  }

// Recompute arc and saga ratings for sagas with interchangeable canon versions (Fish-Man Island,
// Adventures of the Straw Hats, Wano, Egghead) so switching versions updates the displayed ratings.
const weightedRating = (eps: Episode[], key: 'rating' | 'traktRating'): number | null => {
  let sum = 0;
  let total = 0;
  for (const ep of eps) {
    const r = ep[key];
    if (r == null) continue;
    const w = ep.runtime || 24;
    sum += r * w;
    total += w;
  }
  return total ? Math.round((sum / total) * 10 + 1e-9) / 10 : null;
};
for (const saga of guide.sagas) {
  const hasCanonVersion = saga.nodes.some((n) =>
    n.groups.some((g) => g.version && versionSet.get(g.version.split(':')[0])?.canon),
  );
  if (!hasCanonVersion) continue;
  const sagaCanon: Episode[] = [];
  for (const node of saga.nodes) {
    const canon = node.groups.flatMap((g) => g.episodes.filter((e) => e.canon));
    if (!canon.length) continue;
    sagaCanon.push(...canon);
    if (node.groups.some((g) => g.version && versionSet.get(g.version.split(':')[0])?.canon)) {
      const r = weightedRating(canon, 'rating');
      const tr = weightedRating(canon, 'traktRating');
      if (r != null) node.rating = r;
      if (tr != null) node.traktRating = tr;
    }
  }
  if (sagaCanon.length) {
    const r = weightedRating(sagaCanon, 'rating');
    const tr = weightedRating(sagaCanon, 'traktRating');
    if (r != null) saga.rating = r;
    if (tr != null) saga.traktRating = tr;
  }
}

// The Adventures of the Straw Hats, both versions: the One Pace cut comes second, as a check
// of what the manga has.
if (versionChoice.adventures === 'both')
  for (const saga of guide.sagas)
    for (const node of saga.nodes)
      for (const group of node.groups)
        if (group.version?.startsWith('adventures:onepace'))
          group.notes = [
            ...group.notes,
            'Watch this after the original episodes: what One Pace keeps is what the manga\'s cover stories show, the rest was added by the anime.',
          ];

/** Choices shown on the episode their section comes after (Monsters, the ASL filler): episode id -> section. */
export const choiceAt = new Map<string, { key: string; group: Group; node: GuideNode }>();
for (const saga of guide.sagas)
  for (const node of saga.nodes)
    for (const group of node.groups)
      if (group.setting && group.afterEpisode) choiceAt.set(group.afterEpisode, { key: group.setting, group, node });

// Monsters after Thriller Bark: no longer inside episode 13, so no pause, nothing skipped,
// and the "pause here" / "skip the last minute" notes go.
if (versionChoice.monsters === 'after')
  for (const saga of guide.sagas)
    for (const node of saga.nodes)
      for (const group of node.groups) {
        if (group.setting !== 'monsters') continue;
        const anchor = group.afterEpisode;
        delete group.afterEpisode;
        for (const ep of group.episodes) {
          delete ep.skipMinutes;
          ep.notes = (ep.notes ?? []).filter((n) => !/skip the last minute/i.test(n));
        }
        for (const g of node.groups) for (const ep of g.episodes) if (ep.id === anchor) ep.notes = (ep.notes ?? []).filter((n) => !/^Pause at/i.test(n));
      }

// Optional sections you skip (the Episode 491 scene, the ASL filler): hidden, and the episode
// they interrupt has no pause.
for (const saga of guide.sagas)
  for (const node of saga.nodes)
    for (const group of node.groups) {
      if (!group.setting || !versionSet.get(group.setting)?.optional || versionChoice[group.setting] !== 'skip') continue;
      group.skipped = true;
      for (const g of node.groups)
        for (const ep of g.episodes) if (ep.id === group.afterEpisode) ep.notes = (ep.notes ?? []).filter((n) => !/^Pause at/i.test(n));
    }

// Official streaming links, where there is one: Netflix for the Live Action (its show page;
// Netflix has no public per-episode links), Crunchyroll for the original anime (a search, its
// pages have opaque ids), and a JustWatch search for films and specials (which services have
// it in your country).
const NETFLIX_LIVE_ACTION = 'https://www.netflix.com/title/80217863';
const CRUNCHYROLL_ONE_PIECE = 'https://www.crunchyroll.com/search?q=One%20Piece';
const justWatchCountry = (() => {
  const region = (typeof navigator !== 'undefined' ? navigator.language : 'en-US').split('-')[1]?.toLowerCase() ?? 'us';
  return region === 'gb' ? 'uk' : region;
})();
const justWatch = (title: string) => {
  const name = title.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/^(?:One Piece\s+)?(Fun Pace Special|Pace Special|Movie|Film|Special|TV Special)\s*\d*\s*[:-]\s*/i, '').trim();
  const q = /one piece/i.test(name) ? name : `One Piece ${name}`;
  return `https://www.justwatch.com/${justWatchCountry}/search?q=${encodeURIComponent(q)}`;
};
// The One Pace addon the Stremio links open (Preferences): onepace.arl.sh as stored, or
// onepace.e6ip.com through the ids scripts/fetch_stremio_ids.py found.
const stremioAddon = (() => {
  try {
    return JSON.parse(localStorage.getItem('op-prefs-v1') ?? '{}').stremioAddon === 'e6ip' ? 'e6ip' : 'arl';
  } catch {
    return 'arl';
  }
})();
const STREMIO = 'https://web.stremio.com/#/detail/series/';
const e6Seasons = (guide.meta as { stremioSeasons?: { e6ip?: Record<string, number> } }).stremioSeasons?.e6ip ?? {};
const toE6 = (url: string) =>
  url.replace(/\/detail\/series\/onepace(?:\?season=(\d+))?$/, (_, s) => `/detail/series/pp_onepacee${s && e6Seasons[s] ? `?season=${e6Seasons[s]}` : ''}`);
if (stremioAddon === 'e6ip')
  for (const saga of guide.sagas)
    for (const node of saga.nodes)
      for (const group of node.groups) {
        for (const l of group.info?.links ?? []) l.url = toE6(l.url);
        for (const ep of group.episodes) if (ep.stremioAddons?.e6ip) ep.links.stremio = STREMIO + ep.stremioAddons.e6ip;
      }
// Episodes onepace.arl.sh does not have (the newest releases) open in the other addon.
else
  for (const saga of guide.sagas)
    for (const node of saga.nodes)
      for (const group of node.groups)
        for (const ep of group.episodes) if (ep.stremioAddons?.e6ip) ep.links.stremio ??= STREMIO + ep.stremioAddons.e6ip;

for (const saga of guide.sagas)
  for (const node of saga.nodes)
    for (const group of node.groups)
      for (const ep of group.episodes) {
        if (group.kind === 'netflix') ep.links.netflix ??= NETFLIX_LIVE_ACTION;
        if ((group.kind === 'original' || group.kind === 'original-continuation' || (group.kind === 'filler' && !ep.fanEdit && !/^Fun Pace/.test(ep.title))) && /^\s*\d/.test(ep.anime ?? ''))
          ep.links.crunchyroll ??= CRUNCHYROLL_ONE_PIECE;
        if ((ep.traktMovie || group.kind === 'movie') && !ep.fanEdit) ep.links.justwatch ??= justWatch(ep.fullTitle || ep.title);
      }

// Minutes skipped at this placement come off the runtime (Monsters: skip its last minute).
for (const saga of guide.sagas)
  for (const node of saga.nodes)
    for (const group of node.groups)
      for (const ep of group.episodes) if (ep.skipMinutes && ep.runtime) ep.runtime -= ep.skipMinutes;

export interface FlatEpisode {
  ep: Episode;
  group: Group;
  node: GuideNode;
  saga: Saga;
}

export const flatEpisodes: FlatEpisode[] = [];
for (const saga of guide.sagas)
  for (const node of saga.nodes)
    for (const group of node.groups)
      for (const ep of group.episodes) flatEpisodes.push({ ep, group, node, saga });

export const flatById = new Map(flatEpisodes.map((f) => [f.ep.id, f]));

/** Canon-path episode ids (the recommended One Pace viewing route). */
export const canonIds: string[] = flatEpisodes.filter((f) => f.ep.canon).map((f) => f.ep.id);
export const allIds: string[] = flatEpisodes.map((f) => f.ep.id);

/** Official numbered "Pace N" episodes (the 472 canon set stat). */
export const paceNumberedIds: string[] = flatEpisodes
  .filter((f) => f.group.kind === 'onepace' && f.ep.paceNumber != null)
  .map((f) => f.ep.id);

export type ExtraCategory = 'liveAction' | 'movies' | 'specials' | 'filler' | 'original' | 'alternatives';

export const EXTRA_LABELS: Record<ExtraCategory, string> = {
  liveAction: 'Live Action',
  movies: 'Movies',
  specials: 'Specials',
  filler: 'Filler & Fun Pace',
  original: 'Original anime',
  alternatives: 'Alternatives',
};

/** Which hideable "extra" category an entry belongs to, or null for the canon route. */
export function extraCategory(group: Group, node: GuideNode): ExtraCategory | null {
  // Alternatives first: a canon section can still be the version you did not pick.
  if (group.isAlternative || node.isAlternative) return 'alternatives';
  if (group.episodes.length && group.episodes.every((e) => e.canon)) return null;
  if (group.version && versionSet.get(group.version.split(':')[0])?.filler) return 'filler';
  switch (group.kind) {
    case 'netflix':
      return 'liveAction';
    case 'movie':
    case 'upcoming':
      return 'movies';
    case 'special':
    case 'theatre':
      return 'specials';
    case 'filler':
    case 'funpace':
      return 'filler';
    case 'original':
    case 'original-continuation':
      return 'original';
    default:
      return null;
  }
}

/** Episode ids in watch order (document order). */
/**
 * Watch order as shown on screen: sections nested in another one (e.g. the Monsters special
 * in the middle of Thriller Bark) come right after the episode they follow.
 */
export const displayIndex = new Map<string, number>();
{
  let k = 0;
  for (const saga of guide.sagas)
    for (const node of saga.nodes) {
      const ids = new Set(node.groups.flatMap((g) => g.episodes.map((e) => e.id)));
      const inline = new Map<string, Group[]>();
      const top: Group[] = [];
      for (const g of node.groups)
        if (g.afterEpisode && ids.has(g.afterEpisode)) inline.set(g.afterEpisode, [...(inline.get(g.afterEpisode) ?? []), g]);
        else top.push(g);
      const visit = (g: Group) => {
        for (const e of g.episodes) {
          displayIndex.set(e.id, k++);
          for (const child of inline.get(e.id) ?? []) visit(child);
        }
      };
      top.forEach(visit);
    }
}
export const displayOrder: FlatEpisode[] = [...flatEpisodes].sort(
  (a, b) => (displayIndex.get(a.ep.id) ?? 0) - (displayIndex.get(b.ep.id) ?? 0),
);

export const orderedIds: string[] = displayOrder.map((f) => f.ep.id);

const firstIdxOfNode = new Map<string, number>();
const firstIdxOfSaga = new Map<string, number>();
displayOrder.forEach((f, i) => {
  if (!firstIdxOfNode.has(f.node.uid)) firstIdxOfNode.set(f.node.uid, i);
  if (!firstIdxOfSaga.has(f.saga.id)) firstIdxOfSaga.set(f.saga.id, i);
});

export const allIdsOfNode = (nodeUid: string): string[] =>
  flatEpisodes.filter((f) => f.node.uid === nodeUid).map((f) => f.ep.id);
export const allIdsOfSaga = (sagaId: string): string[] =>
  flatEpisodes.filter((f) => f.saga.id === sagaId).map((f) => f.ep.id);
export const idsBeforeNode = (nodeUid: string): string[] =>
  orderedIds.slice(0, firstIdxOfNode.get(nodeUid) ?? 0);
export const idsBeforeSaga = (sagaId: string): string[] =>
  orderedIds.slice(0, firstIdxOfSaga.get(sagaId) ?? 0);

/** Split "Egghead 13 - The Emperor's Crew" into a safe label and a subtitle. */
export function splitTitle(title: string): { label: string; subtitle: string } {
  const i = title.indexOf(' - ');
  if (i > 0) return { label: title.slice(0, i), subtitle: title.slice(i + 3) };
  return { label: title, subtitle: '' };
}

export function tierForRating(rating: number | null): Tier | null {
  if (rating == null) return null;
  for (const t of tiers) if (rating >= t.min) return t;
  return tiers[tiers.length - 1];
}

const KIND_LABELS: Record<string, string> = {
  onepace: 'One Pace',
  onigashima: 'Onigashima Paced',
  'onigashima-plus': 'Onigashima+',
  'kuma-shaved': 'Kuma Cut / Shaved',
  netflix: 'Live Action',
  remake: 'THE ONE PIECE',
  funpace: 'Fun Pace',
  original: 'Original Anime',
  'original-continuation': 'Original Anime',
  log: 'One Piece Log',
  movie: 'Movie',
  special: 'Special',
  filler: 'Filler',
  theatre: 'One Pace Special',
  upcoming: 'Upcoming',
  other: 'Extra',
};

export function kindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? 'Extra';
}

/** Color accent per group kind (tailwind text/border friendly hex). */
const KIND_COLORS: Record<string, string> = {
  onepace: '#0ea5e9',
  onigashima: '#0ea5e9',
  'onigashima-plus': '#8b5cf6',
  'kuma-shaved': '#0ea5e9',
  netflix: '#e50914',
  remake: '#e50914',
  funpace: '#a855f7',
  original: '#64748b',
  'original-continuation': '#64748b',
  log: '#f59e0b',
  movie: '#d97706',
  special: '#0d9488',
  filler: '#64748b',
  theatre: '#0d9488',
  upcoming: '#64748b',
  other: '#64748b',
};

export function kindColor(kind: string): string {
  return KIND_COLORS[kind] ?? '#64748b';
}
