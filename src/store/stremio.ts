import { createSignal } from 'solid-js';
import { flatById, flatEpisodes } from '../lib/guide';
import { isWatched, onWatchedChange, progress } from './progress';

const KEY = 'op-stremio-v1';
const API = 'https://api.strem.io/api';

const META_URLS: Record<string, string> = {
  onepace: 'https://onepace.arl.sh/meta/series/onepace.json',
  pp_onepacee: 'https://onepace.e6ip.com/meta/series/pp_onepacee.json',
};

interface StremioState {
  authKey: string;
  email: string | null;
  autoSync: boolean;
  lastSyncedAt: number | null;
  lastMessage: string | null;
  lastError: string | null;
  syncing: boolean;
}

function load(): StremioState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        authKey: typeof p.authKey === 'string' ? p.authKey : '',
        email: typeof p.email === 'string' ? p.email : null,
        autoSync: p.autoSync !== false,
        lastSyncedAt: typeof p.lastSyncedAt === 'number' ? p.lastSyncedAt : null,
        lastMessage: null,
        lastError: null,
        syncing: false,
      };
    }
  } catch {
    /* ignore */
  }
  return { authKey: '', email: null, autoSync: true, lastSyncedAt: null, lastMessage: null, lastError: null, syncing: false };
}

const [stremio, setStremio] = createSignal<StremioState>(load());
export { stremio };

export const isStremioConnected = () => !!stremio().authKey;

function save(next: StremioState) {
  setStremio(next);
  try {
    const { authKey, email, autoSync, lastSyncedAt } = next;
    localStorage.setItem(KEY, JSON.stringify({ authKey, email, autoSync, lastSyncedAt }));
  } catch {
    /* ignore */
  }
}

export function setStremioAutoSync(autoSync: boolean) {
  save({ ...stremio(), autoSync });
}

export function disconnectStremio() {
  pending.clear();
  clearTimeout(timer);
  save({ authKey: '', email: null, autoSync: true, lastSyncedAt: null, lastMessage: 'Disconnected.', lastError: null, syncing: false });
}

async function apiPost(path: string, body: Record<string, unknown>) {
  const resp = await fetch(`${API}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data?.error) {
    throw new Error(data?.error?.message || data?.error || `Stremio API returned ${resp.status}`);
  }
  return data;
}

/** Connect using an existing Stremio authKey (no password needed). */
export async function connectStremioKey(authKey: string): Promise<void> {
  const key = authKey.trim();
  if (!key) throw new Error('Paste your Stremio authKey first.');
  setStremio((s) => ({ ...s, syncing: true, lastError: null, lastMessage: null }));
  try {
    const res = await apiPost('getUser', { authKey: key });
    const email: string | null = res?.result?.email ?? null;
    save({ ...stremio(), authKey: key, email, syncing: false, lastError: null, lastMessage: email ? `Connected as ${email}.` : 'Connected to Stremio.' });
  } catch (e) {
    setStremio((s) => ({ ...s, syncing: false, lastError: (e as Error).message }));
    throw e;
  }
}

/** Connect using Stremio email & password; only the returned authKey is kept locally. */
export async function connectStremioLogin(email: string, password: string): Promise<void> {
  if (!email.trim() || !password) throw new Error('Enter your Stremio email and password.');
  setStremio((s) => ({ ...s, syncing: true, lastError: null, lastMessage: null }));
  try {
    const res = await apiPost('login', { email: email.trim(), password, type: 'Login' });
    const key: string | undefined = res?.result?.authKey;
    const userEmail: string | null = res?.result?.user?.email ?? email.trim();
    if (!key) throw new Error('Login succeeded but no authKey was returned.');
    save({ ...stremio(), authKey: key, email: userEmail, syncing: false, lastError: null, lastMessage: `Connected as ${userEmail}.` });
  } catch (e) {
    setStremio((s) => ({ ...s, syncing: false, lastError: (e as Error).message }));
    throw e;
  }
}

// ---- Stremio target parsing --------------------------------------------------

type Target = { type: 'series'; seriesId: string; videoId: string } | { type: 'movie'; movieId: string };

function targetOf(epId: string): Target | null {
  const f = flatById.get(epId);
  // Never mark a whole episode watched in Stremio for a short clip entry.
  if (!f || f.ep.clip) return null;
  const url = f.ep.links.stremio;
  if (!url) return null;
  const sm = url.match(/#\/detail\/series\/([^/?#]+)\/([^/?#]+)/);
  if (sm) {
    return { type: 'series', seriesId: decodeURIComponent(sm[1]), videoId: decodeURIComponent(sm[2]) };
  }
  const mm = url.match(/#\/detail\/movie\/([^/?#]+)/);
  if (mm) return { type: 'movie', movieId: decodeURIComponent(mm[1]) };
  return null;
}

// ---- Meta & watched bitfield helpers -----------------------------------------

interface SeriesMeta {
  name: string;
  poster: string;
  videoIds: string[];
}

const metaCache = new Map<string, SeriesMeta>();

async function getSeriesMeta(seriesId: string): Promise<SeriesMeta> {
  const hit = metaCache.get(seriesId);
  if (hit) return hit;
  const url = META_URLS[seriesId] ?? `https://v3-cinemeta.strem.io/meta/series/${encodeURIComponent(seriesId)}.json`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Could not load Stremio metadata for ${seriesId} (${resp.status}).`);
  const data = await resp.json();
  const meta = data?.meta ?? {};
  const videos: { id?: string }[] = Array.isArray(meta.videos) ? meta.videos : [];
  const out: SeriesMeta = {
    name: meta.name || seriesId,
    poster: meta.poster || '',
    videoIds: videos.map((v) => v.id).filter((id): id is string => typeof id === 'string'),
  };
  metaCache.set(seriesId, out);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function zlibDecompress(bytes: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  void writer.write(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  void writer.close();
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}

async function zlibCompress(bytes: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  void writer.write(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  void writer.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}

/** Decode Stremio's `<anchorId>:<anchorLen>:<base64_zlib_bitfield>` into a Set of watched videoIds. */
async function decodeWatched(encoded: string | null | undefined, videoIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (!encoded || typeof encoded !== 'string') return out;
  const last = encoded.lastIndexOf(':');
  if (last < 0) return out;
  const prev = encoded.lastIndexOf(':', last - 1);
  if (prev < 0) return out;
  const anchorId = encoded.slice(0, prev);
  const anchorLen = Number(encoded.slice(prev + 1, last));
  const b64 = encoded.slice(last + 1);
  if (!b64 || !Number.isFinite(anchorLen)) return out;
  const anchorIdx = videoIds.indexOf(anchorId);
  if (anchorIdx < 0) return out;
  try {
    const bitBytes = await zlibDecompress(base64ToBytes(b64));
    const offset = anchorIdx - (anchorLen - 1);
    const totalBits = bitBytes.length * 8;
    for (let i = 0; i < totalBits; i++) {
      const idx = i + offset;
      if (idx < 0 || idx >= videoIds.length) continue;
      if ((bitBytes[i >> 3] >> (i & 7)) & 1) out.add(videoIds[idx]);
    }
  } catch {
    /* ignore malformed existing bitfield */
  }
  return out;
}

/** Encode a Set of watched videoIds into Stremio's `<anchorId>:<anchorLen>:<base64_zlib_bitfield>` string. */
async function encodeWatched(watchedSet: Set<string>, videoIds: string[]): Promise<string> {
  if (!videoIds.length || !watchedSet.size) return '';
  let maxIdx = -1;
  for (let i = 0; i < videoIds.length; i++) if (watchedSet.has(videoIds[i])) maxIdx = i;
  if (maxIdx < 0) return '';
  const byteLen = Math.max(1, Math.ceil(videoIds.length / 8));
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i <= maxIdx; i++) {
    if (watchedSet.has(videoIds[i])) bytes[i >> 3] |= 1 << (i & 7);
  }
  const compressed = await zlibCompress(bytes);
  return `${videoIds[maxIdx]}:${maxIdx + 1}:${bytesToBase64(compressed)}`;
}

// ---- Sync operations ---------------------------------------------------------

async function sendBatch(updates: Map<string, boolean>): Promise<number> {
  const authKey = stremio().authKey;
  if (!authKey || !updates.size) return 0;

  const seriesUpdates = new Map<string, Map<string, boolean>>();
  const movieUpdates = new Map<string, boolean>();
  let touched = 0;

  for (const [epId, w] of updates) {
    const t = targetOf(epId);
    if (!t) continue;
    touched++;
    if (t.type === 'series') {
      const m = seriesUpdates.get(t.seriesId) ?? new Map<string, boolean>();
      m.set(t.videoId, w);
      seriesUpdates.set(t.seriesId, m);
    } else {
      movieUpdates.set(t.movieId, w);
    }
  }

  const allIds = [...seriesUpdates.keys(), ...movieUpdates.keys()];
  if (!allIds.length) return 0;

  const getRes = await apiPost('datastoreGet', { authKey, collection: 'libraryItem', ids: allIds, all: false });
  const existing = new Map<string, Record<string, any>>();
  for (const it of Array.isArray(getRes?.result) ? getRes.result : []) {
    if (it?._id) existing.set(it._id, it);
  }

  const nowIso = new Date().toISOString();
  const changes: Record<string, any>[] = [];

  for (const [seriesId, vids] of seriesUpdates) {
    const meta = await getSeriesMeta(seriesId);
    const cur = existing.get(seriesId);
    const watchedSet = await decodeWatched(cur?.state?.watched, meta.videoIds);
    for (const [vid, w] of vids) {
      if (!meta.videoIds.includes(vid)) continue;
      if (w) watchedSet.add(vid);
      else watchedSet.delete(vid);
    }
    const encoded = await encodeWatched(watchedSet, meta.videoIds);
    const lastVid = [...vids.entries()].reverse().find(([, w]) => w)?.[0];
    changes.push({
      _id: seriesId,
      name: cur?.name || meta.name,
      type: cur?.type || 'series',
      poster: cur?.poster || meta.poster,
      posterShape: cur?.posterShape || 'poster',
      removed: cur?.removed ?? true,
      temp: cur?.temp ?? true,
      _ctime: cur?._ctime || nowIso,
      _mtime: nowIso,
      state: {
        lastWatched: lastVid ? nowIso : cur?.state?.lastWatched || nowIso,
        timeWatched: cur?.state?.timeWatched ?? 0,
        timeOffset: cur?.state?.timeOffset ?? 0,
        overallTimeWatched: cur?.state?.overallTimeWatched ?? 0,
        timesWatched: cur?.state?.timesWatched ?? 0,
        flaggedWatched: cur?.state?.flaggedWatched ?? 0,
        duration: cur?.state?.duration ?? 0,
        video_id: lastVid || cur?.state?.video_id || null,
        watched: encoded,
        noNotif: cur?.state?.noNotif ?? false,
      },
    });
  }

  for (const [movieId, w] of movieUpdates) {
    const cur = existing.get(movieId);
    const entry = flatEpisodes.find((f) => f.ep.links.stremio?.includes(`/movie/${movieId}`));
    changes.push({
      _id: movieId,
      name: cur?.name || entry?.ep.fullTitle || entry?.ep.title || movieId,
      type: cur?.type || 'movie',
      poster: cur?.poster || '',
      posterShape: cur?.posterShape || 'poster',
      removed: cur?.removed ?? true,
      temp: cur?.temp ?? true,
      _ctime: cur?._ctime || nowIso,
      _mtime: nowIso,
      state: {
        lastWatched: nowIso,
        timeWatched: cur?.state?.timeWatched ?? 0,
        timeOffset: 0,
        overallTimeWatched: cur?.state?.overallTimeWatched ?? 0,
        timesWatched: w ? Math.max(1, cur?.state?.timesWatched ?? 0) : 0,
        flaggedWatched: w ? 1 : 0,
        duration: cur?.state?.duration ?? 0,
        video_id: movieId,
        watched: cur?.state?.watched ?? null,
        noNotif: cur?.state?.noNotif ?? false,
      },
    });
  }

  if (changes.length) {
    await apiPost('datastorePut', { authKey, collection: 'libraryItem', changes });
  }
  return touched;
}

/** Push every locally watched episode with a Stremio link to your Stremio account. */
export async function pushAllWatchedToStremio(): Promise<void> {
  if (!isStremioConnected()) return;
  const updates = new Map<string, boolean>();
  for (const id of Object.keys(progress.watched)) if (isWatched(id) && targetOf(id)) updates.set(id, true);
  if (!updates.size) {
    setStremio((s) => ({ ...s, lastMessage: 'No watched episodes with Stremio links to push.', lastError: null }));
    return;
  }
  setStremio((s) => ({ ...s, syncing: true, lastError: null, lastMessage: null }));
  try {
    const n = await sendBatch(updates);
    save({ ...stremio(), syncing: false, lastSyncedAt: Date.now(), lastError: null, lastMessage: `Marked ${n} entries watched on Stremio.` });
  } catch (e) {
    setStremio((s) => ({ ...s, syncing: false, lastError: (e as Error).message }));
  }
}

// Auto-sync individual changes (debounced 2s) when connected with auto-sync enabled.
const pending = new Map<string, boolean>();
let timer: ReturnType<typeof setTimeout> | undefined;

async function flush() {
  clearTimeout(timer);
  timer = undefined;
  if (!isStremioConnected() || !stremio().autoSync || !pending.size) return;
  const batch = new Map(pending);
  pending.clear();
  setStremio((s) => ({ ...s, syncing: true, lastError: null }));
  try {
    const n = await sendBatch(batch);
    save({ ...stremio(), syncing: false, lastSyncedAt: Date.now(), lastError: null, lastMessage: n ? `Synced ${n} to Stremio.` : sMsg() });
  } catch (e) {
    for (const [id, w] of batch) if (!pending.has(id)) pending.set(id, w);
    setStremio((s) => ({ ...s, syncing: false, lastError: `Stremio sync failed: ${(e as Error).message}` }));
  }
}

const sMsg = () => stremio().lastMessage;

onWatchedChange((ids, watched) => {
  if (!isStremioConnected() || !stremio().autoSync) return;
  let any = false;
  for (const id of ids) {
    if (!targetOf(id)) continue;
    pending.set(id, watched);
    any = true;
  }
  if (!any) return;
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), 2000);
});
