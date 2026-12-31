import { focusAfterSync } from '../lib/focus';
import { createStore } from 'solid-js/store';
import { config, traktConfigured } from '../config';
import { flatById, guide, versionChoice } from '../lib/guide';
import { PACE_WINDOW_DAYS, type Play } from '../lib/pace';
import type { Episode } from '../types';
import { applyWatchTimes, onWatchedChange, progress, watchedAt } from './progress';
import { resetPrefsSync, syncPrefs } from './prefsSync';

const KEY = 'op-trakt-v1';
const API = 'https://api.trakt.tv';
const TOKEN_URL = `${API}/oauth/token`;

interface TraktState {
  accessToken: string | null;
  refreshToken: string | null;
  expiresAt: number | null; // epoch seconds
  username: string | null;
  /** Display name and avatar of the signed-in Trakt account. */
  name: string | null;
  avatar: string | null;
  status: 'idle' | 'connecting' | 'syncing';
  lastMessage: string | null;
  /** When watched history was last exchanged with Trakt (ms epoch). */
  lastSyncedAt: number | null;
  /** Our episode ids that map to a Trakt episode (known after the map is built). */
  mapped: Record<string, true>;
  /** Your own Trakt ratings (1-10), by our episode id. */
  myRatings: Record<string, number>;
  /** Your One Piece plays on Trakt in the last 28 days, for the pace (see stats.ts). */
  pacePlays: Play[] | null;
}

function load(): TraktState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { status: 'idle', lastMessage: null, mapped: {}, myRatings: {}, pacePlays: null, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return {
    accessToken: null,
    refreshToken: null,
    expiresAt: null,
    username: null,
    name: null,
    avatar: null,
    status: 'idle',
    lastMessage: null,
    lastSyncedAt: null,
    mapped: {},
    myRatings: {},
    pacePlays: null,
  };
}

const [trakt, setTrakt] = createStore<TraktState>(load());
export { trakt };

function persist() {
  const { accessToken, refreshToken, expiresAt, username, name, avatar, lastSyncedAt, pacePlays, myRatings } = trakt;
  try {
    localStorage.setItem(KEY, JSON.stringify({ accessToken, refreshToken, expiresAt, username, name, avatar, lastSyncedAt, pacePlays, myRatings }));
  } catch {
    /* ignore */
  }
}

export const isConnected = () => !!trakt.accessToken;

const redirectUri = () => window.location.origin + window.location.pathname;

// ---- PKCE helpers ------------------------------------------------------------

function base64url(bytes: ArrayBuffer): string {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function makePkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(64)).buffer);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(digest) };
}

// ---- auth --------------------------------------------------------------------

/** Kick off the PKCE login (redirects away to Trakt). */
export async function connect() {
  if (!traktConfigured()) {
    alert('Set traktClientId in src/config.ts first.');
    return;
  }
  const state = crypto.randomUUID();
  const { verifier, challenge } = await makePkce();
  sessionStorage.setItem('trakt_state', state);
  sessionStorage.setItem('trakt_verifier', verifier);
  const u = new URL('https://trakt.tv/oauth/authorize');
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', config.traktClientId);
  u.searchParams.set('redirect_uri', redirectUri());
  u.searchParams.set('state', state);
  u.searchParams.set('code_challenge', challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  window.location.href = u.toString();
}

export function disconnect() {
  resetPrefsSync();
  setTrakt({ accessToken: null, refreshToken: null, expiresAt: null, username: null, name: null, avatar: null, lastMessage: 'Disconnected.', myRatings: {}, lastSyncedAt: null, pacePlays: null });
  persist();
}

/** On app load: if we returned from Trakt with ?code=, exchange it for a token. */
export async function handleRedirectCallback(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const state = params.get('state');
  if (!code) return;

  const clean = window.location.origin + window.location.pathname;
  window.history.replaceState({}, '', clean);

  const verifier = sessionStorage.getItem('trakt_verifier');
  if (!state || state !== sessionStorage.getItem('trakt_state') || !verifier) {
    setTrakt('lastMessage', 'Trakt login failed: state/verifier mismatch.');
    return;
  }
  setTrakt('status', 'connecting');
  try {
    const resp = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        client_id: config.traktClientId,
        redirect_uri: redirectUri(),
        grant_type: 'authorization_code',
        code_verifier: verifier,
      }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.access_token) throw new Error(data.error_description || data.error || 'token exchange failed');
    sessionStorage.removeItem('trakt_verifier');
    setTrakt({
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Math.floor(Date.now() / 1000) + (data.expires_in ?? 7776000),
      status: 'idle',
    });
    persist();
    await fetchUsername();
    await syncPrefs();
    setTrakt('lastMessage', 'Connected to Trakt. Pulling your history…');
    await pullFromTrakt();
    await loadMyRatings();
  } catch (e) {
    setTrakt({ status: 'idle', lastMessage: 'Trakt login failed: ' + (e as Error).message });
  }
}

async function ensureToken(): Promise<string | null> {
  if (!trakt.accessToken) return null;
  if (trakt.expiresAt && trakt.expiresAt - 60 < Math.floor(Date.now() / 1000) && trakt.refreshToken) {
    try {
      const resp = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          refresh_token: trakt.refreshToken,
          client_id: config.traktClientId,
          redirect_uri: redirectUri(),
          grant_type: 'refresh_token',
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.access_token) {
        setTrakt({
          accessToken: data.access_token,
          refreshToken: data.refresh_token,
          expiresAt: Math.floor(Date.now() / 1000) + (data.expires_in ?? 7776000),
        });
        persist();
      }
    } catch {
      /* keep old token */
    }
  }
  return trakt.accessToken;
}

export async function traktFetch(path: string, init?: RequestInit): Promise<Response> {
  const token = await ensureToken();
  return fetch(API + path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'trakt-api-version': '2',
      'trakt-api-key': config.traktClientId,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers || {}),
    },
  });
}

/** Load the signed-in account's username, display name and avatar (and remember them). */
async function fetchUsername() {
  try {
    const r = await traktFetch('/users/settings');
    if (!r.ok) return;
    const u = (await r.json()).user ?? {};
    setTrakt({
      username: u.username ?? u.ids?.slug ?? null,
      name: u.name || null,
      avatar: u.images?.avatar?.full ?? null,
    });
    persist();
  } catch {
    /* ignore */
  }
}

// ---- episode mapping ---------------------------------------------------------
// The mapping is computed at build time (scripts/fetch_trakt_ratings.py) and stored on each
// episode: One Pace releases point at the Trakt "one-pace" show, the Live Action at
// "one-piece-2023" and the One Piece Log at "one-piece-log-fish-man-island-saga"
// (`traktEpisode`, with `show` set when it is not the One Pace show), and
// community cuts (Onigashima Paced, Kuma Cut / Shaved Egghead) point at the
// original anime episodes they cover on the "one-piece" show (`traktAnime`).

const ANIME_SHOW = 'one-piece';

interface MapResult {
  toTrakt: Map<string, number>; // our episode id -> One Pace trakt episode id
  fromTrakt: Map<number, string>; // One Pace trakt episode id -> our episode id
  bySeasonEp: Map<string, string>; // "<show>:<season>:<episode>" -> our episode id (One Pace and Live Action)
  toAnime: Map<string, [number, number, number][]>; // our id -> anime [season, number, trakt]
  toMovie: Map<string, number>; // our id -> Trakt movie id (movies and specials)
  fromMovie: Map<number, string[]>; // Trakt movie id -> our ids (a film can appear twice)
  /**
   * Entries made of original anime episodes (Fun Pace, Onigashima Paced, Boat Piece, uncut
   * originals): your rating is your average of those episodes, and rating it rates them all.
   */
  toAnimeEps: Map<string, number[]>; // our id -> anime trakt episode ids
  fromAnimeEp: Map<number, string[]>; // anime trakt episode id -> our ids covering it
  matched: number;
  total: number;
}

let cachedMap: MapResult | null = null;

function getMap(): Promise<MapResult> {
  if (cachedMap) return Promise.resolve(cachedMap);
  const toTrakt = new Map<string, number>();
  const fromTrakt = new Map<number, string>();
  const bySeasonEp = new Map<string, string>();
  const toAnime = new Map<string, [number, number, number][]>();
  const toMovie = new Map<string, number>();
  const fromMovie = new Map<number, string[]>();
  const toAnimeEps = new Map<string, number[]>();
  const fromAnimeEp = new Map<number, string[]>();
  let total = 0;
  for (const s of guide.sagas)
    for (const n of s.nodes)
      for (const g of n.groups)
        for (const e of g.episodes as Episode[]) {
          if (e.links.onepace || e.canon) total++;
          const t = e.traktEpisode;
          if (t?.trakt) {
            toTrakt.set(e.id, t.trakt);
            fromTrakt.set(t.trakt, e.id);
            bySeasonEp.set(`${t.show ?? config.traktShowSlug}:${t.season}:${t.number}`, e.id);
          } else if (e.traktAnime?.length) {
            toAnime.set(e.id, e.traktAnime);
            const eps = e.traktAnime.map((a) => a[2]).filter(Boolean);
            if (eps.length) {
              toAnimeEps.set(e.id, eps);
              for (const t of eps) fromAnimeEp.set(t, [...(fromAnimeEp.get(t) ?? []), e.id]);
            }
          }
          if (e.traktMovie) {
            total++;
            toMovie.set(e.id, e.traktMovie.trakt);
            fromMovie.set(e.traktMovie.trakt, [...(fromMovie.get(e.traktMovie.trakt) ?? []), e.id]);
          }
        }
  cachedMap = { toTrakt, fromTrakt, bySeasonEp, toAnime, toMovie, fromMovie, toAnimeEps, fromAnimeEp, matched: toTrakt.size + toAnime.size + toMovie.size, total };
  setTrakt('mapped', Object.fromEntries([...toTrakt.keys(), ...toMovie.keys(), ...toAnimeEps.keys()].map((k) => [k, true as const])));
  return Promise.resolve(cachedMap);
}

// ---- sync --------------------------------------------------------------------

/** Last pull in this page session (not persisted, so each page load pulls once). */
let lastPullAt = 0;

/** Completed episodes of a Trakt show: "<season>:<episode>" -> last watched time (ms, 0 if unknown). */
async function completedMap(slug: string, specials = false): Promise<Map<string, number>> {
  const r = await traktFetch(`/shows/${slug}/progress/watched?hidden=false&specials=${specials}`);
  if (r.status === 404) return new Map();
  if (!r.ok) throw new Error(`progress ${r.status}`);
  const prog = await r.json();
  const done = new Map<string, number>();
  for (const season of prog.seasons || [])
    for (const ep of season.episodes || [])
      if (ep.completed) done.set(`${season.number}:${ep.number}`, ep.last_watched_at ? Date.parse(ep.last_watched_at) || 0 : 0);
  return done;
}

/** Pull watched history from Trakt and mark matching episodes watched locally (with Trakt's dates). */
export async function pullFromTrakt(): Promise<void> {
  if (!isConnected()) return;
  setTrakt('status', 'syncing');
  try {
    const map = await getMap();
    const times: Record<string, number> = {};
    const shows = new Set([...map.bySeasonEp.keys()].map((k) => k.split(':')[0]));
    for (const show of shows)
      for (const [key, t] of await completedMap(show)) {
        const ourId = map.bySeasonEp.get(`${show}:${key}`);
        if (ourId) times[ourId] = t;
      }
    // A community cut counts as watched once every anime episode it covers is watched.
    if (map.toAnime.size) {
      const anime = await completedMap(ANIME_SHOW);
      for (const [ourId, eps] of map.toAnime)
        if (eps.every(([s, n]) => anime.has(`${s}:${n}`))) times[ourId] = Math.max(...eps.map(([s, n]) => anime.get(`${s}:${n}`) ?? 0));
    }
    // Movies and specials.
    if (map.toMovie.size) {
      const r = await traktFetch('/sync/watched/movies');
      if (r.ok)
        for (const it of await r.json()) {
          const t = it.last_watched_at ? Date.parse(it.last_watched_at) || 0 : 0;
          for (const ourId of map.fromMovie.get(it.movie?.ids?.trakt) ?? []) times[ourId] = t;
        }
    }
    // Silent: these came from Trakt, so they must not be pushed back.
    applyWatchTimes(times);
    focusAfterSync();
    const ratingsPulled = await loadMyRatings();
    lastPullAt = Date.now();
    setTrakt('lastSyncedAt', lastPullAt);
    persist();
    const rText = ratingsPulled != null ? ` and ${ratingsPulled} ratings` : ' (ratings failed to load)';
    setTrakt({ status: 'idle', lastMessage: `Pulled ${Object.keys(times).length} watched${rText} from Trakt (${map.matched}/${map.total} episodes mapped).` });
    void loadTraktPace();
  } catch (e) {
    setTrakt({ status: 'idle', lastMessage: 'Pull failed: ' + (e as Error).message });
  }
}

/** Trakt ids (episodes and movies) of this guide that already have a play on Trakt. */
async function alreadyOnTrakt(map: MapResult): Promise<{ episodes: Set<number>; movies: Set<number> }> {
  const episodes = new Set<number>();
  for (const show of new Set([...map.bySeasonEp.keys()].map((k) => k.split(':')[0])))
    for (const key of (await completedMap(show, true)).keys()) {
      const t = map.toTrakt.get(map.bySeasonEp.get(`${show}:${key}`) ?? '');
      if (t != null) episodes.add(t);
    }
  if (map.toAnime.size) {
    const anime = await completedMap(ANIME_SHOW, true);
    for (const eps of map.toAnime.values()) for (const [s, n, tid] of eps) if (anime.has(`${s}:${n}`)) episodes.add(tid);
  }
  const movies = new Set<number>();
  if (map.toMovie.size) {
    const r = await traktFetch('/sync/watched/movies');
    if (!r.ok) throw new Error(`watched movies ${r.status}`);
    for (const it of await r.json()) if (it.movie?.ids?.trakt) movies.add(it.movie.ids.trakt);
  }
  return { episodes, movies };
}

async function sendHistory(ourIds: string[], watched: boolean, keepalive = false): Promise<number> {
  const map = await getMap();
  const ids = new Set<number>();
  const movies = new Set<number>();
  for (const id of ourIds) {
    const t = map.toTrakt.get(id);
    if (t != null) ids.add(t);
    for (const [, , tid] of map.toAnime.get(id) ?? []) ids.add(tid);
    const m = map.toMovie.get(id);
    if (m != null) movies.add(m);
  }
  if (!watched) {
    // Keep anime episodes / films that another still-watched entry also covers.
    const changing = new Set(ourIds);
    for (const [ourId, eps] of map.toAnime)
      if (!changing.has(ourId) && progress.watched[ourId]) for (const [, , tid] of eps) ids.delete(tid);
    for (const [ourId, m] of map.toMovie) if (!changing.has(ourId) && progress.watched[ourId]) movies.delete(m);
  }
  if (!ids.size && !movies.size) return 0;
  const r = await traktFetch(watched ? '/sync/history' : '/sync/history/remove', {
    method: 'POST',
    body: JSON.stringify({
      episodes: [...ids].map((trakt) => ({ ids: { trakt } })),
      movies: [...movies].map((trakt) => ({ ids: { trakt } })),
    }),
    keepalive,
  });
  if (!r.ok) throw new Error(`history ${r.status}`);
  return ourIds.filter((id) => map.toTrakt.has(id) || map.toAnime.has(id) || map.toMovie.has(id)).length;
}

/**
 * Push locally-watched entries that Trakt does not have yet, with the time you watched them.
 * Trakt adds a new play for everything it is sent, so what it already has must be left out.
 */
export async function pushToTrakt(watchedLocalIds: string[]): Promise<void> {
  if (!isConnected()) return;
  setTrakt('status', 'syncing');
  try {
    const map = await getMap();
    const have = await alreadyOnTrakt(map);
    const episodes = new Map<number, number>();
    const movies = new Map<number, number>();
    for (const id of watchedLocalIds) {
      const at = watchedAt(id) ?? 0;
      const t = map.toTrakt.get(id);
      for (const e of [...(t != null ? [t] : []), ...(map.toAnime.get(id) ?? []).map(([, , tid]) => tid)])
        if (e && !have.episodes.has(e)) episodes.set(e, at);
      const m = map.toMovie.get(id);
      if (m != null && !have.movies.has(m)) movies.set(m, at);
    }
    const n = episodes.size + movies.size;
    if (n) {
      const list = (items: Map<number, number>) =>
        [...items].map(([trakt, at]) => ({ ...(at > 0 ? { watched_at: new Date(at).toISOString() } : {}), ids: { trakt } }));
      const r = await traktFetch('/sync/history', { method: 'POST', body: JSON.stringify({ episodes: list(episodes), movies: list(movies) }) });
      if (!r.ok) throw new Error(`history ${r.status}`);
    }
    setTrakt({ status: 'idle', lastMessage: n ? `Pushed ${n} new to Trakt.` : 'Trakt already has everything you watched.' });
  } catch (e) {
    setTrakt({ status: 'idle', lastMessage: 'Push failed: ' + (e as Error).message });
  }
}

/**
 * Push locally saved ratings (episodes, movies, seasons, and One Piece Log Season 1 average)
 * to Trakt when they are missing or different on Trakt. Useful after re-mapping entries like
 * One Piece Log or restoring a local backup.
 */
export async function pushRatingsToTrakt(): Promise<void> {
  if (!isConnected()) return;
  setTrakt('status', 'syncing');
  try {
    const map = await getMap();
    const [re, rm, rs] = await Promise.all([
      traktFetch('/sync/ratings/episodes'),
      traktFetch('/sync/ratings/movies'),
      traktFetch('/sync/ratings/seasons'),
    ]);
    if (!re.ok) throw new Error(`ratings ${re.status}`);
    if (!rm.ok) throw new Error(`movie ratings ${rm.status}`);
    if (!rs.ok) throw new Error(`season ratings ${rs.status}`);

    const remoteEp = new Map<number, number>();
    for (const it of await re.json()) if (it.episode?.ids?.trakt && it.rating) remoteEp.set(it.episode.ids.trakt, it.rating);
    const remoteMovie = new Map<number, number>();
    for (const it of await rm.json()) if (it.movie?.ids?.trakt && it.rating) remoteMovie.set(it.movie.ids.trakt, it.rating);
    const remoteSeason = new Map<number, number>();
    for (const it of await rs.json()) if (it.season?.ids?.trakt && it.rating) remoteSeason.set(it.season.ids.trakt, it.rating);

    const episodes = new Map<number, number>();
    for (const [ourId, tid] of map.toTrakt) {
      const v = trakt.myRatings[ourId];
      if (typeof v === 'number' && v >= 1 && v <= 10 && remoteEp.get(tid) !== Math.round(v)) episodes.set(tid, Math.round(v));
    }
    const movies = new Map<number, number>();
    for (const [ourId, mid] of map.toMovie) {
      const v = trakt.myRatings[ourId];
      if (typeof v === 'number' && v >= 1 && v <= 10 && remoteMovie.get(mid) !== Math.round(v)) movies.set(mid, Math.round(v));
    }
    const seasons = new Map<number, number>();
    for (const [k, v] of Object.entries(trakt.myRatings)) {
      if (!k.startsWith('season:') || typeof v !== 'number' || v < 1 || v > 10) continue;
      const sid = Number(k.slice(7));
      if (Number.isFinite(sid) && sid > 0 && remoteSeason.get(sid) !== Math.round(v)) seasons.set(sid, Math.round(v));
    }
    const logAgg = logSeasonAvg();
    if (logAgg && remoteSeason.get(LOG_SEASON_TRAKT) !== logAgg.rounded) seasons.set(LOG_SEASON_TRAKT, logAgg.rounded);

    const total = episodes.size + movies.size + seasons.size;
    if (!total) {
      setTrakt({ status: 'idle', lastMessage: 'All mapped local ratings are already synced to Trakt.' });
      return;
    }

    const r = await traktFetch('/sync/ratings', {
      method: 'POST',
      body: JSON.stringify({
        episodes: [...episodes].map(([trakt, rating]) => ({ rating, ids: { trakt } })),
        movies: [...movies].map(([trakt, rating]) => ({ rating, ids: { trakt } })),
        seasons: [...seasons].map(([trakt, rating]) => ({ rating, ids: { trakt } })),
      }),
    });
    if (!r.ok) throw new Error(`ratings ${r.status}`);
    const data = await r.json().catch(() => ({}));
    const added = (data?.added?.episodes ?? 0) + (data?.added?.movies ?? 0) + (data?.added?.seasons ?? 0);
    const missing = (data?.not_found?.episodes?.length ?? 0) + (data?.not_found?.movies?.length ?? 0) + (data?.not_found?.seasons?.length ?? 0);
    setTrakt('lastSyncedAt', Date.now());
    persist();
    setTrakt({
      status: 'idle',
      lastMessage: missing
        ? `Pushed ${added || total - missing} ratings to Trakt (${missing} not found on Trakt).`
        : `Pushed ${added || total} ratings to Trakt.`,
    });
  } catch (e) {
    setTrakt({ status: 'idle', lastMessage: 'Push ratings failed: ' + (e as Error).message });
  }
}

// Every local change (single checkbox, Mark arc/saga, Catch up, Mark all) is queued and sent
// to Trakt in one batch shortly after, so bulk actions sync too without flooding the API.
const pending = new Map<string, boolean>();
let flushTimer: ReturnType<typeof setTimeout> | undefined;

async function flush(keepalive = false) {
  clearTimeout(flushTimer);
  flushTimer = undefined;
  if (!isConnected() || !pending.size) return;
  const batch = new Map(pending);
  pending.clear();
  const add: string[] = [];
  const remove: string[] = [];
  for (const [id, w] of batch) (w ? add : remove).push(id);
  try {
    const a = add.length ? await sendHistory(add, true, keepalive) : 0;
    const r = remove.length ? await sendHistory(remove, false, keepalive) : 0;
    setTrakt('lastSyncedAt', Date.now());
    persist();
    if (a || r) setTrakt('lastMessage', `Synced to Trakt: ${a} added, ${r} removed.`);
    if (a || r) void loadTraktPace(); // your pace includes what you just marked
  } catch (e) {
    // Put the changes back (newer local changes win) and retry in 30 s.
    for (const [id, w] of batch) if (!pending.has(id)) pending.set(id, w);
    flushTimer = setTimeout(() => flush(), 30_000);
    setTrakt('lastMessage', 'Trakt sync failed, will retry: ' + (e as Error).message);
  }
}

onWatchedChange((ids, watched) => {
  if (!isConnected()) return;
  for (const id of ids) pending.set(id, watched);
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, 1500);
});

// ---- pace from Trakt history ---------------------------------------------------

/** Trakt shows that are part of this guide. */
const PACE_SHOWS = new Set(['one-pace', 'one-piece', 'one-piece-2023', 'one-piece-log-fish-man-island-saga']);

/**
 * Measure your watching pace from Trakt: every One Piece play (One Pace, original anime,
 * Live Action, One Piece Log, films) in the last 28 days, using this guide's real lengths
 * where known. Bulk-added history is filtered out when the pace is measured (stats.ts).
 */
export async function loadTraktPace(): Promise<void> {
  if (!isConnected()) return;
  try {
    const map = await getMap();
    const since = new Date(Date.now() - PACE_WINDOW_DAYS * 86_400_000).toISOString();
    const plays: Play[] = [];
    for (let page = 1; page <= 10; page++) {
      const r = await traktFetch(`/sync/history?start_at=${encodeURIComponent(since)}&limit=500&page=${page}&extended=full`);
      if (!r.ok) break;
      const items: any[] = await r.json();
      for (const it of items) {
        const t = Date.parse(it.watched_at);
        if (!t) continue;
        if (it.type === 'episode' && PACE_SHOWS.has(it.show?.ids?.slug)) {
          const ours = map.fromTrakt.get(it.episode?.ids?.trakt);
          const runtime = (ours && flatById.get(ours)?.ep.runtime) || it.episode?.runtime || 24;
          plays.push({ t, min: runtime });
        } else if (it.type === 'movie' && /one piece|monsters/i.test(it.movie?.title ?? '')) {
          plays.push({ t, min: it.movie?.runtime || 100 });
        }
      }
      const pages = Number(r.headers.get('X-Pagination-Page-Count') ?? '1');
      if (page >= pages) break;
    }
    setTrakt('pacePlays', plays);
    persist();
  } catch {
    /* keep the previous pace */
  }
}

// ---- ratings -----------------------------------------------------------------

/** Your ratings of the original anime episodes that entries are made of (trakt id -> 1-10). */
const animeMine = new Map<number, number>();

/** Your rating of entries made of anime episodes: the average of the ones you rated. */
function animeAverages(map: MapResult, ids: Iterable<string>): Record<string, number | undefined> {
  const out: Record<string, number | undefined> = {};
  for (const id of ids) {
    const rated = (map.toAnimeEps.get(id) ?? []).map((t) => animeMine.get(t)).filter((r): r is number => r != null);
    out[id] = rated.length ? Math.round((rated.reduce((a, b) => a + b, 0) / rated.length) * 10) / 10 : undefined;
  }
  return out;
}

/** Load your own episode, movie and season ratings from Trakt. */
export async function loadMyRatings(): Promise<number | null> {
  if (!isConnected()) return null;
  try {
    const map = await getMap();
    const mine: Record<string, number> = {};
    animeMine.clear();
    const r = await traktFetch('/sync/ratings/episodes');
    if (!r.ok) throw new Error(`ratings ${r.status}`);
    for (const it of await r.json()) {
      const ours = map.fromTrakt.get(it.episode?.ids?.trakt);
      if (ours && it.rating) mine[ours] = it.rating;
      if (it.rating && map.fromAnimeEp.has(it.episode?.ids?.trakt)) animeMine.set(it.episode.ids.trakt, it.rating);
    }
    Object.assign(mine, animeAverages(map, map.toAnimeEps.keys()));
    if (map.toMovie.size) {
      const rm = await traktFetch('/sync/ratings/movies');
      if (!rm.ok) throw new Error(`movie ratings ${rm.status}`);
      for (const it of await rm.json())
        for (const ours of map.fromMovie.get(it.movie?.ids?.trakt) ?? []) if (it.rating) mine[ours] = it.rating;
    }
    // Arcs: your season ratings on the One Pace show, keyed "season:<trakt id>".
    const rs = await traktFetch('/sync/ratings/seasons');
    if (!rs.ok) throw new Error(`season ratings ${rs.status}`);
    for (const it of await rs.json()) if (it.season?.ids?.trakt && it.rating) mine[`season:${it.season.ids.trakt}`] = it.rating;
    // Merge with locally saved ratings so ratings for entries removed from Trakt (like One Pace) are never wiped.
    setTrakt('myRatings', { ...trakt.myRatings, ...mine });
    persist();
    return Object.keys(mine).length;
  } catch (e) {
    setTrakt('lastMessage', 'Loading ratings failed: ' + (e as Error).message);
    return null;
  }
}

async function checkRatingsResponse(r: Response, kind: 'episodes' | 'movies' | 'seasons', isRemove: boolean): Promise<void> {
  if (!r.ok) throw new Error(`ratings ${r.status}`);
  if (isRemove) return;
  const data = await r.json().catch(() => null);
  const notFound = data?.not_found?.[kind];
  if (Array.isArray(notFound) && notFound.length) {
    throw new Error(`${notFound.length} item${notFound.length === 1 ? '' : 's'} not found on Trakt`);
  }
}

/** Clean copy of locally saved ratings for JSON backup. */
export function exportRatings(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(trakt.myRatings)) if (typeof v === 'number' && v > 0) out[k] = v;
  return out;
}

/** Restore ratings from a JSON backup (returns number of ratings imported). */
export function importRatings(raw: unknown, merge = false): number {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 0;
  const clean: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'number' && v > 0 && v <= 10) clean[k] = v;
  setTrakt('myRatings', merge ? { ...trakt.myRatings, ...clean } : clean);
  persist();
  return Object.keys(clean).length;
}

/** One Piece Log: both arcs share one Trakt season (Season 1), rated as their average. */
export const LOG_SHOW = 'one-piece-log-fish-man-island-saga';
export const LOG_SEASON_TRAKT = 533862;
export const LOG_ARC_KEYS: Record<string, string> = {
  'return-to-sabaody-arc': 'log-arc:return-to-sabaody-arc',
  'fish-man-island-arc': 'log-arc:fish-man-island-arc',
};
export const isLogArc = (nodeId?: string) => !!nodeId && nodeId in LOG_ARC_KEYS && versionChoice.fishman !== 'onepace';

/** Exact average (and count) of the rated One Piece Log arcs (Return to Sabaody & Fish-Man Island). */
export function logSeasonAvg(): { avg: number; rounded: number; count: number; parts: string[] } | null {
  const labels: Record<string, string> = {
    'return-to-sabaody-arc': 'Return to Sabaody',
    'fish-man-island-arc': 'Fish-Man Island',
  };
  let sum = 0;
  let count = 0;
  const parts: string[] = [];
  for (const [nodeId, key] of Object.entries(LOG_ARC_KEYS)) {
    const v = trakt.myRatings[key];
    if (typeof v === 'number' && v > 0) {
      sum += v;
      count++;
      parts.push(`${labels[nodeId]} (${v})`);
    }
  }
  if (!count) return null;
  const avg = sum / count;
  return { avg, rounded: Math.min(10, Math.max(1, Math.round(avg))), count, parts };
}

/**
 * Rate one of the One Piece Log arcs (stored locally without touching One Pace's Trakt seasons),
 * and sync the average of the rated Log arcs to One Piece Log Season 1 on Trakt.
 */
export async function rateLogArc(nodeId: string, rating: number | null): Promise<void> {
  const key = LOG_ARC_KEYS[nodeId];
  if (!key) return;
  setTrakt('myRatings', key, rating ?? undefined!);
  persist();
  if (!isConnected()) return;
  const agg = logSeasonAvg();
  await rateSeason(LOG_SEASON_TRAKT, agg ? agg.rounded : null);
}

/** Rate an arc (its season of the One Pace show on Trakt) 1-10, or remove your rating with null. */
export async function rateSeason(seasonTraktId: number, rating: number | null): Promise<void> {
  if (!isConnected()) return;
  const key = `season:${seasonTraktId}`;
  const prev = trakt.myRatings[key];
  setTrakt('myRatings', key, rating ?? undefined!);
  persist();
  try {
    const item = { ...(rating == null ? {} : { rating }), ids: { trakt: seasonTraktId } };
    const r = await traktFetch(rating == null ? '/sync/ratings/remove' : '/sync/ratings', {
      method: 'POST',
      body: JSON.stringify({ seasons: [item] }),
    });
    await checkRatingsResponse(r, 'seasons', rating == null);
  } catch (e) {
    setTrakt('myRatings', key, prev ?? undefined!);
    persist();
    setTrakt('lastMessage', 'Rating failed: ' + (e as Error).message);
  }
}

/** Rate an episode, movie or special on Trakt (1-10), or remove your rating with null. */
export async function rateEpisode(ourId: string, rating: number | null): Promise<void> {
  if (!isConnected()) return;
  const map = await getMap();
  const episode = map.toTrakt.get(ourId);
  const movie = map.toMovie.get(ourId);
  const anime = episode == null && movie == null ? map.toAnimeEps.get(ourId) : undefined;
  if (anime) return rateAnime(map, anime, rating);
  if (episode == null && movie == null) return;
  // A film listed twice (main and alternative placement) shares one rating.
  const same = movie != null ? (map.fromMovie.get(movie) ?? [ourId]) : [ourId];
  const prev = trakt.myRatings[ourId];
  for (const id of same) setTrakt('myRatings', id, rating ?? undefined!);
  persist();
  try {
    const item = { ...(rating == null ? {} : { rating }), ids: { trakt: (episode ?? movie)! } };
    const r = await traktFetch(rating == null ? '/sync/ratings/remove' : '/sync/ratings', {
      method: 'POST',
      body: JSON.stringify(episode != null ? { episodes: [item] } : { movies: [item] }),
    });
    await checkRatingsResponse(r, episode != null ? 'episodes' : 'movies', rating == null);
  } catch (e) {
    for (const id of same) setTrakt('myRatings', id, prev ?? undefined!);
    persist();
    setTrakt('lastMessage', 'Rating failed: ' + (e as Error).message);
  }
}

/**
 * Rate the original anime episodes an entry is made of (all with the same rating), then update
 * every entry that covers any of them (the Fun Pace cut and the original episodes, for example).
 */
async function rateAnime(map: MapResult, eps: number[], rating: number | null): Promise<void> {
  const before = new Map(eps.map((t) => [t, animeMine.get(t)]));
  const touched = new Set(eps.flatMap((t) => map.fromAnimeEp.get(t) ?? []));
  const apply = () => {
    for (const [id, v] of Object.entries(animeAverages(map, touched))) setTrakt('myRatings', id, v!);
  };
  for (const t of eps) rating == null ? animeMine.delete(t) : animeMine.set(t, rating);
  apply();
  persist();
  try {
    const items = eps.map((t) => ({ ...(rating == null ? {} : { rating }), ids: { trakt: t } }));
    const r = await traktFetch(rating == null ? '/sync/ratings/remove' : '/sync/ratings', {
      method: 'POST',
      body: JSON.stringify({ episodes: items }),
    });
    await checkRatingsResponse(r, 'episodes', rating == null);
  } catch (e) {
    for (const [t, v] of before) v == null ? animeMine.delete(t) : animeMine.set(t, v);
    apply();
    persist();
    setTrakt('lastMessage', 'Rating failed: ' + (e as Error).message);
  }
}

/** On app start with a saved login: build the episode map and load your ratings. */
const AUTO_PULL_EVERY = 5 * 60_000;

/** Pull from Trakt if the last exchange is older than 5 minutes. */
async function autoPull() {
  if (!isConnected() || trakt.status !== 'idle') return;
  if (lastPullAt && Date.now() - lastPullAt < AUTO_PULL_EVERY) return;
  await pullFromTrakt();
  await syncPrefs();
}

let listenersAdded = false;

/**
 * On app start with a saved login: load the profile, episode map and ratings, then pull
 * your watched history. While the page is open it pulls again when you come back to the tab
 * (at most every 5 minutes), and sends pending changes when the tab is hidden or closed.
 */
export async function initTrakt(): Promise<void> {
  if (!isConnected()) return;
  if (!listenersAdded) {
    listenersAdded = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush(true);
      else autoPull();
    });
    window.addEventListener('pagehide', () => flush(true));
  }
  try {
    await fetchUsername();
    await syncPrefs();
    await getMap();
    const prevPull = lastPullAt;
    await autoPull();
    if (lastPullAt === prevPull) await loadMyRatings();
    await loadTraktPace();
  } catch {
    /* ignore; the menu shows errors on manual actions */
  }
}
