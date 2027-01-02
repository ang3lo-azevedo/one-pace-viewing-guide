/**
 * The guide as a Stremio / AIOStreams addon: which videos it lists, and in what order, for a set
 * of preferences. Plain data in, plain data out, so the same rules serve
 *  - the default addon on the site (scripts/build_addon_files.ts),
 *  - addon links carrying your preferences (worker/index.ts),
 *  - the button that makes those links (Preferences.tsx).
 *
 * They follow guide.ts, filter.ts and layout.ts; the source is public/stremio/source.json, made
 * by scripts/build_stremio_addon.py.
 */
import { readVersions, versionSet, type Versions } from './versions.ts';

export interface AddonOptions {
  versions: Versions;
  liveAction: string;
  /** Extra types left out: "liveAction", "movies", "specials", "filler", "original". */
  hidden: string[];
  canonOnly: boolean;
  hideNonCanon: boolean;
  /** A season per arc, or per saga. */
  seasons: 'arc' | 'saga';
  /** With a season per saga: Egghead and Elbaph apart. */
  splitFinalSaga: boolean;
  rating: 'imdb' | 'trakt';
  /** Episode names left out, as with Spoiler-safe on the site. */
  hideNames: boolean;
}

interface SourceVideo {
  id: string;
  title: string;
  label: string;
  released: string;
  facts: string;
  notes: string[];
  text: string;
  rating?: number;
  trakt?: number;
  thumbnail?: string;
  runtime?: number;
  filler?: boolean;
}
interface SourceFilm {
  id: string;
  name: string;
  notes: string[];
  text: string;
  rating?: number;
  trakt?: number;
  year?: string;
  released?: string;
  runtime?: number;
}
interface SourceEntry {
  id: string;
  canon?: boolean;
  nonCanon?: boolean;
  videos?: SourceVideo[];
  film?: SourceFilm;
}
interface SourceGroup {
  id: string;
  kind: string;
  version?: string;
  setting?: string;
  afterEpisode?: string;
  entries: SourceEntry[];
}
interface SourceNode {
  id: string;
  type: string;
  title: string;
  version?: string;
  /** The season's number (arcs, and what is apart from them), the one an arc has on Trakt, and picture. */
  season?: number;
  trakt?: number;
  poster?: string;
  /** Pictures for a version you can pick, as "<set>:<value>". */
  posters?: Record<string, string>;
  groups: SourceGroup[];
}
export interface AddonSource {
  poster: string;
  sagas: { id: string; title: string; poster?: string; posters?: Record<string, string>; nodes: SourceNode[] }[];
}

const SITE = 'https://ang3lo-azevedo.github.io/one-pace-viewing-guide';
export const META_ID = 'opguide';
const FILMS_ID = 'opguide-films';
/** A film among the episodes, before its IMDb id. */
export const FILM = 'opfilm_';

const HIDEABLE = ['liveAction', 'movies', 'specials', 'filler', 'original'];
const LIVE_ACTION = ['arc', 'safe', 'post-enies-lobby-arc', 'thriller-bark-arc', 'dressrosa-arc'];
/** Live Action by season once safe, as in layout.ts. */
const SEASON_SAFE_ARC: Record<string, string> = { '1': 'post-enies-lobby-arc', '2': 'dressrosa-arc' };

export const DEFAULT_OPTIONS: AddonOptions = {
  versions: readVersions({}),
  liveAction: 'arc',
  hidden: [],
  canonOnly: false,
  hideNonCanon: false,
  seasons: 'arc',
  splitFinalSaga: false,
  rating: 'imdb',
  hideNames: false,
};

// ---- preferences in the link ---------------------------------------------------
// "fishman.onepace~live.safe~hide.movies_specials~canon": only what differs from the defaults.

export function encodeOptions(o: AddonOptions): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(o.versions))
    if (value !== DEFAULT_OPTIONS.versions[key]) parts.push(`${key}.${value}`);
  if (o.liveAction !== 'arc') parts.push(`live.${o.liveAction}`);
  const hidden = HIDEABLE.filter((x) => o.hidden.includes(x));
  if (hidden.length) parts.push(`hide.${hidden.join('_')}`);
  if (o.canonOnly) parts.push('canon');
  if (o.hideNonCanon) parts.push('storyonly');
  if (o.seasons === 'saga') parts.push('sagas');
  if (o.splitFinalSaga) parts.push('split');
  if (o.rating === 'trakt') parts.push('rating.trakt');
  if (o.hideNames) parts.push('nonames');
  return parts.join('~');
}

/** Anything unknown is ignored, so an old link keeps working when a preference goes away. */
export function decodeOptions(text: string): AddonOptions {
  const o: AddonOptions = { ...DEFAULT_OPTIONS, versions: { ...DEFAULT_OPTIONS.versions } };
  for (const part of text.split('~')) {
    const [key, value = ''] = part.split('.');
    if (key === 'live' && LIVE_ACTION.includes(value)) o.liveAction = value;
    else if (key === 'hide') o.hidden = value.split('_').filter((x) => HIDEABLE.includes(x));
    else if (key === 'canon') o.canonOnly = true;
    else if (key === 'storyonly') o.hideNonCanon = true;
    else if (key === 'sagas') o.seasons = 'saga';
    else if (key === 'split') o.splitFinalSaga = true;
    else if (key === 'rating' && value === 'trakt') o.rating = 'trakt';
    else if (key === 'nonames') o.hideNames = true;
    else if (versionSet.get(key)?.options.some((x) => x.value === value)) o.versions[key] = value;
  }
  return o;
}

// ---- which entries, in what order ------------------------------------------------

/** Whether a "<set>:<value>|<value>" section is the version you picked. */
function picked(version: string, o: AddonOptions): boolean {
  const [set, values] = version.split(':');
  // The hybrid Fish-Man Island is One Piece Log with another ending (see entriesOf).
  const pick = set === 'fishman' && o.versions[set] === 'hybrid' ? 'log' : o.versions[set];
  return values.split('|').includes(pick);
}

/** The picture of the version you picked, else the usual one. */
function posterOf(x: { poster?: string; posters?: Record<string, string> }, o: AddonOptions): string | undefined {
  return Object.entries(x.posters ?? {}).find(([version]) => picked(version, o))?.[1] ?? x.poster;
}

function category(group: SourceGroup, canon: boolean): string | null {
  if (canon) return null;
  if (group.version && versionSet.get(group.version.split(':')[0])?.filler) return 'filler';
  if (group.kind === 'netflix') return 'liveAction';
  if (group.kind === 'movie') return 'movies';
  if (group.kind === 'special' || group.kind === 'theatre') return 'specials';
  if (group.kind === 'filler' || group.kind === 'funpace') return 'filler';
  if (group.kind === 'original' || group.kind === 'original-continuation') return 'original';
  return null;
}

interface Item {
  entry: SourceEntry;
  inside: boolean;
  /** The section it pauses for is gone or elsewhere, so its "Pause at" note goes too. */
  noPause: boolean;
}

/** The entries of an arc in watch order; Live Action that goes elsewhere is handed to `move`. */
function entriesOf(node: SourceNode, o: AddonOptions, move: (arc: string, item: Item) => void): Item[] {
  if (node.version && !picked(node.version, o)) return [];
  const ids = new Set(node.groups.flatMap((g) => g.entries.map((e) => e.id)));
  const inline = new Map<string, SourceGroup[]>();
  const top: SourceGroup[] = [];
  const noPause = new Set<string>();
  for (const g of node.groups) {
    const optional = g.setting ? versionSet.get(g.setting) : undefined;
    const after = g.afterEpisode;
    if (after && optional?.optional && o.versions[g.setting!] === 'skip') {
      noPause.add(after);
      continue;
    }
    if (after && g.setting === 'monsters' && o.versions.monsters === 'after') {
      noPause.add(after);
      top.push(g);
    } else if (after && ids.has(after)) inline.set(after, [...(inline.get(after) ?? []), g]);
    else top.push(g);
  }

  const out: Item[] = [];
  const visit = (g: SourceGroup, inside: boolean) => {
    const shown = !g.version || picked(g.version, o);
    const canonSet = !!g.version && !!versionSet.get(g.version.split(':')[0])?.canon;
    const canonOf = (e: SourceEntry) => canonSet || !!e.canon;
    const cat = category(g, g.entries.length > 0 && g.entries.every(canonOf));
    const hybrid = o.versions.fishman === 'hybrid' && node.id === 'fish-man-island-arc' && g.id === 'one-piece-log';
    const add = (e: SourceEntry) => {
      if (o.hideNonCanon && e.nonCanon) return;
      if (o.canonOnly ? !canonOf(e) : cat && o.hidden.includes(cat)) return;
      const item = { entry: e, inside, noPause: noPause.has(e.id) };
      const season = g.kind === 'netflix' && o.liveAction !== 'arc' ? e.videos?.[0]?.id.split(':')[1] : undefined;
      if (season) move(o.liveAction === 'safe' ? (SEASON_SAFE_ARC[season] ?? 'dressrosa-arc') : o.liveAction, item);
      else out.push(item);
    };
    for (const e of g.entries) {
      if (shown && !(hybrid && e.id.endsWith('%3A21'))) add(e);
      for (const child of inline.get(e.id) ?? []) visit(child, true);
    }
    // One Pace's Fish-Man Island 23-24 instead of the rushed Log 21.
    if (hybrid)
      for (const other of node.groups)
        if (other.id === 'one-pace-alternative' && !other.afterEpisode)
          for (const e of other.entries) if (/:fishman-island-2[34]$/.test(e.id)) add(e);
  };
  for (const g of top) visit(g, false);
  return out;
}

interface Season {
  /** Fixed for arcs, so a season's rating stays with its arc whatever is left out. */
  number?: number;
  trakt?: number;
  title: string;
  poster?: string;
  items: Item[];
}

function seasonsOf(source: AddonSource, o: AddonOptions): Season[] {
  const moved = new Map<string, Item[]>();
  const move = (arc: string, item: Item) => moved.set(arc, [...(moved.get(arc) ?? []), item]);
  const sagas = source.sagas.map((saga) => ({ saga, nodes: saga.nodes.map((node) => ({ node, items: entriesOf(node, o, move) })) }));

  const seasons: Season[] = [];
  if (o.seasons === 'arc') {
    for (const { nodes } of sagas) {
      // As on the site: specials, films and filler outside the arcs are apart.
      for (const { node, items } of nodes)
        if (node.season)
          seasons.push({
            number: node.season,
            trakt: node.trakt,
            title: node.title.replace(/ Arc$/, ''),
            poster: posterOf(node, o),
            items: [...items, ...(moved.get(node.id) ?? [])],
          });
    }
    return seasons;
  }
  sagas.forEach(({ saga, nodes }, i) => {
    const split = o.splitFinalSaga && i === sagas.length - 1;
    let season: Season = { title: saga.title, poster: posterOf(saga, o), items: [] };
    const waiting: Item[] = [];
    if (!split) seasons.push(season);
    for (const { node, items } of nodes) {
      const all = [...items, ...(moved.get(node.id) ?? [])];
      if (split && node.type === 'arc') {
        // Specials before the first arc join it (layout.ts).
        season = { title: node.title.replace(/ Arc$/, ''), poster: posterOf(node, o), items: waiting.splice(0) };
        seasons.push(season);
      }
      (split && !seasons.includes(season) ? waiting : season.items).push(...all);
    }
  });
  return seasons;
}

// ---- the addon's answers -----------------------------------------------------------

/** The films the guide has, by IMDb id. */
export const filmsOf = (source: AddonSource) =>
  new Set(source.sagas.flatMap((s) => s.nodes.flatMap((n) => n.groups.flatMap((g) => g.entries.flatMap((e) => (e.film ? [e.film.id] : []))))));

/** `asEpisodes`: the films also among the episodes, for where something finds their streams (worker/films.ts). */
export function buildAddon(source: AddonSource, o: AddonOptions, asEpisodes = false) {
  const videos: Record<string, unknown>[] = [];
  const films: Record<string, unknown>[] = [];
  const seasons: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  const score = (x: { rating?: number; trakt?: number }) => (o.rating === 'trakt' ? (x.trakt ?? x.rating) : x.rating);
  const lines = (...parts: string[]) => parts.filter(Boolean).join('\n');

  for (const season of seasonsOf(source, o)) {
    let number = 0;
    const at = season.number ?? seasons.length + 1;
    const start = () => {
      if (!number) seasons.push({ season: at, name: season.title, ...(season.poster && { poster: season.poster }), ...(season.trakt && { trakt: season.trakt }) });
    };
    for (const { entry, inside, noPause } of season.items) {
      const film = entry.film;
      if (film && !seen.has(film.id)) {
        seen.add(film.id);
        const before = videos[videos.length - 1];
        const notes = inside ? film.notes : film.notes.filter((n) => !/skip the last minute/i.test(n));
        if (before && !asEpisodes) before.overview += `\n${inside ? 'During this episode' : 'Next in the guide'}: ${film.name}, in the guide's film list.`;
        const rating = score(film);
        films.push({
          id: film.id,
          type: 'movie',
          name: film.name,
          poster: `https://images.metahub.space/poster/medium/${film.id}/img`,
          background: `https://images.metahub.space/background/medium/${film.id}/img`,
          description: lines(before ? `Watch ${inside ? 'during' : 'after'} "${before.title}"` : '', ...notes, film.text),
          ...(film.year && { releaseInfo: film.year }),
          ...(rating && { imdbRating: rating.toFixed(1) }),
        });
        if (asEpisodes) {
          start();
          videos.push({
            id: FILM + film.id,
            title: film.name,
            season: at,
            episode: ++number,
            released: `${film.released ?? '2000-01-01'}T00:00:00.000Z`,
            overview: lines('Film', ...notes, o.hideNames ? '' : film.text),
            thumbnail: `https://images.metahub.space/background/medium/${film.id}/img`,
            ...(rating && { rating }),
            ...(film.runtime && { runtime: `${film.runtime} min` }),
          });
        }
      }
      for (const v of entry.videos ?? []) {
        if (seen.has(v.id)) continue;
        seen.add(v.id);
        start();
        number++;
        const rating = score(v);
        videos.push({
          id: v.id,
          title: o.hideNames ? v.label : v.title,
          season: at,
          episode: number,
          released: `${v.released}T00:00:00.000Z`,
          overview: lines(v.facts, ...(noPause ? v.notes.filter((n) => !/^Pause at/i.test(n)) : v.notes), o.hideNames ? '' : v.text),
          ...(v.thumbnail && { thumbnail: v.thumbnail }),
          ...(rating && { rating }),
          ...(v.runtime && { runtime: `${v.runtime} min` }),
          ...(v.filler && { filler: true }),
        });
      }
    }
  }

  const preview = {
    id: META_ID,
    type: 'series',
    name: 'One Pace Viewing Guide',
    poster: source.poster,
    posterShape: 'poster',
    background: 'https://images.metahub.space/background/medium/tt0388629/img',
    genres: ['Animation', 'Action', 'Adventure'],
    description:
      `One Piece in the best order: One Pace, the specials, Live Action and the filler worth watching, arc by arc. The films are ${asEpisodes ? 'seasons too, and ' : ''}in their own list.`,
  };
  return {
    manifest: {
      id: 'io.github.ang3lo-azevedo.one-pace-viewing-guide',
      version: '1.5.0',
      name: 'One Pace Viewing Guide',
      description:
        `The One Pace viewing guide as one series, in watch order. It has no videos itself${asEpisodes ? ', only torrents for the films' : ''}: install a One Pace addon and your usual addons for the streams.`,
      logo: `${SITE}/icon-512.png`,
      types: ['series', 'movie'],
      resources: ['catalog', { name: 'meta', types: ['series'], idPrefixes: [META_ID] }, ...(asEpisodes ? [{ name: 'stream', types: ['series'], idPrefixes: [FILM] }] : [])],
      idPrefixes: asEpisodes ? [META_ID, FILM] : [META_ID],
      catalogs: [
        { type: 'series', id: META_ID, name: 'One Pace Viewing Guide' },
        { type: 'movie', id: FILMS_ID, name: 'One Pace Viewing Guide Films' },
      ],
    },
    [`catalog/series/${META_ID}`]: { metas: [preview] },
    [`catalog/movie/${FILMS_ID}`]: { metas: films },
    [`meta/series/${META_ID}`]: { meta: { ...preview, releaseInfo: '1999-', website: `${SITE}/`, seasons, videos } },
  } as Record<string, unknown>;
}
