import { createEffect, createRoot, createSignal } from 'solid-js';
import { buildSnapshot, DEFAULT_SHARE_OPTIONS, parseSnapshotText, type SharedSnapshot, type ShareOptions } from './share';
import { progress } from '../store/progress';
import { trakt } from '../store/trakt';
import { prefs } from '../store/prefs';

const KEY = 'op-gist-share-v1';
const FILE_NAME = 'one-pace-progress.json';
const GIST_HASH = '#gist=';
const GIST_ID_RE = /^[a-f0-9]{10,40}$/i;

export interface GistConfig {
  /** Personal GitHub token with only `gist` permission. Stored only in this browser. */
  token: string;
  gistId: string | null;
  name: string;
  autoSync: boolean;
  shareOptions: ShareOptions;
  lastSyncedAt: number | null;
  lastError: string | null;
  syncing: boolean;
}

function normalizeShareOptions(raw: unknown): ShareOptions {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    progress: o.progress !== false,
    dates: o.dates !== false,
    ratings: o.ratings !== false,
    prefs: o.prefs !== false,
  };
}

function loadConfig(): GistConfig {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        token: typeof p.token === 'string' ? p.token : '',
        gistId: typeof p.gistId === 'string' && GIST_ID_RE.test(p.gistId) ? p.gistId : null,
        name: typeof p.name === 'string' ? p.name.slice(0, 40) : '',
        autoSync: p.autoSync !== false,
        shareOptions: normalizeShareOptions(p.shareOptions),
        lastSyncedAt: typeof p.lastSyncedAt === 'number' ? p.lastSyncedAt : null,
        lastError: null,
        syncing: false,
      };
    }
  } catch {
    /* ignore */
  }
  return {
    token: '',
    gistId: null,
    name: '',
    autoSync: true,
    shareOptions: { ...DEFAULT_SHARE_OPTIONS },
    lastSyncedAt: null,
    lastError: null,
    syncing: false,
  };
}

const [gistState, setGistState] = createSignal<GistConfig>(loadConfig());
export { gistState };

function save(next: GistConfig) {
  setGistState(next);
  try {
    const { token, gistId, name, autoSync, shareOptions, lastSyncedAt } = next;
    localStorage.setItem(KEY, JSON.stringify({ token, gistId, name, autoSync, shareOptions, lastSyncedAt }));
  } catch {
    /* ignore */
  }
}

export function updateGistPrefs(patch: Partial<Pick<GistConfig, 'name' | 'autoSync' | 'shareOptions'>>) {
  save({ ...gistState(), ...patch });
}

export function disconnectGist() {
  lastPayloadHash = '';
  save({
    token: '',
    gistId: null,
    name: gistState().name,
    autoSync: true,
    shareOptions: gistState().shareOptions,
    lastSyncedAt: null,
    lastError: null,
    syncing: false,
  });
}

export function gistShareUrl(gistId = gistState().gistId): string {
  if (!gistId) return '';
  return `${window.location.origin}${window.location.pathname}${GIST_HASH}${gistId}`;
}

export function gistPageUrl(gistId = gistState().gistId): string {
  if (!gistId) return '';
  return `https://gist.github.com/${gistId}`;
}

export function readGistIdFromHash(): string | null {
  const hash = window.location.hash;
  if (!hash.startsWith(GIST_HASH)) return null;
  const id = hash.slice(GIST_HASH.length).trim();
  return GIST_ID_RE.test(id) ? id : null;
}

/** Public read-only fetch for anyone opening `#gist=<id>`. Never needs a token. */
export async function fetchGistSnapshot(gistId: string): Promise<SharedSnapshot> {
  if (!GIST_ID_RE.test(gistId)) throw new Error('Invalid Gist link.');
  const resp = await fetch(`https://api.github.com/gists/${gistId}`, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (resp.status === 404) throw new Error('Shared Gist not found (it may have been deleted).');
  if (!resp.ok) throw new Error(`GitHub returned ${resp.status}.`);
  const data = await resp.json();
  const file = data?.files?.[FILE_NAME] ?? Object.values(data?.files ?? {})[0];
  if (!file) throw new Error('This Gist does not contain a progress file.');
  const content: string = file.truncated && file.raw_url ? await (await fetch(file.raw_url)).text() : file.content;
  const snap = parseSnapshotText(content);
  if (!snap) throw new Error('Could not read the progress file in this Gist.');
  return snap;
}

function stablePayload(name: string, opts: ShareOptions): { json: string; fingerprint: string } {
  const snap = buildSnapshot(name, opts);
  const { at: _at, ...rest } = snap;
  return { json: JSON.stringify(snap, null, 2), fingerprint: JSON.stringify(rest) };
}

let lastPayloadHash = '';
let inflight = false;

/** Create a new unlisted (secret) Gist or connect to an existing one, then upload current state. */
export async function connectGist(token: string, name: string, existingGistId?: string, opts?: ShareOptions): Promise<string> {
  const cleanToken = token.trim();
  if (!cleanToken) throw new Error('Paste a GitHub token with the gist permission first.');
  const trimmedId = existingGistId?.trim() || '';
  if (trimmedId && !GIST_ID_RE.test(trimmedId)) throw new Error('Gist ID should be the hex ID from the end of a gist.github.com URL.');

  const shareOptions = opts ?? gistState().shareOptions;
  const { json, fingerprint } = stablePayload(name, shareOptions);
  setGistState((s) => ({ ...s, syncing: true, lastError: null }));
  try {
    const resp = await fetch(trimmedId ? `https://api.github.com/gists/${trimmedId}` : 'https://api.github.com/gists', {
      method: trimmedId ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...(trimmedId ? {} : { description: 'One Pace Viewing Guide progress & ratings', public: false }),
        files: { [FILE_NAME]: { content: json } },
      }),
    });
    if (!resp.ok) {
      const msg = resp.status === 401 ? 'Invalid GitHub token (needs gist permission).' : resp.status === 404 ? 'Gist not found or token lacks access.' : `GitHub returned ${resp.status}.`;
      throw new Error(msg);
    }
    const data = await resp.json();
    const gistId: string = data.id;
    lastPayloadHash = fingerprint;
    save({
      token: cleanToken,
      gistId,
      name: name.trim().slice(0, 40),
      autoSync: gistState().autoSync,
      shareOptions,
      lastSyncedAt: Date.now(),
      lastError: null,
      syncing: false,
    });
    return gistId;
  } catch (e) {
    setGistState((s) => ({ ...s, syncing: false, lastError: (e as Error).message }));
    throw e;
  }
}

/** Upload the latest progress, ratings, and preferences to the connected Gist. */
export async function syncGistNow(force = false): Promise<boolean> {
  const cur = gistState();
  if (!cur.token || !cur.gistId || inflight) return false;
  const { json, fingerprint } = stablePayload(cur.name, cur.shareOptions);
  if (!force && fingerprint === lastPayloadHash) return false;
  inflight = true;
  setGistState((s) => ({ ...s, syncing: true, lastError: null }));
  try {
    const resp = await fetch(`https://api.github.com/gists/${cur.gistId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${cur.token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ files: { [FILE_NAME]: { content: json } } }),
    });
    if (!resp.ok) {
      const msg = resp.status === 404 ? 'Gist was deleted on GitHub. Reconnect to create a new one.' : resp.status === 401 ? 'GitHub token expired or invalid.' : `GitHub returned ${resp.status}.`;
      throw new Error(msg);
    }
    lastPayloadHash = fingerprint;
    save({ ...gistState(), lastSyncedAt: Date.now(), lastError: null, syncing: false });
    return true;
  } catch (e) {
    setGistState((s) => ({ ...s, syncing: false, lastError: (e as Error).message }));
    return false;
  } finally {
    inflight = false;
  }
}

// Automatically update the Gist shortly after any local progress, ratings, or selection change.
let timer: ReturnType<typeof setTimeout> | undefined;
createRoot(() => {
  createEffect(() => {
    const cur = gistState();
    // Track reactive sources so any edit triggers a debounced upload.
    JSON.stringify(progress.watched);
    JSON.stringify(progress.half);
    JSON.stringify(trakt.myRatings);
    JSON.stringify([prefs.canonOnly, prefs.hideNonCanon, prefs.hiddenExtras, prefs.versions]);
    JSON.stringify(cur.shareOptions);
    cur.name;
    if (!cur.token || !cur.gistId || !cur.autoSync) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      void syncGistNow();
    }, 3000);
  });
});
