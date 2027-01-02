/**
 * github.com/ang3lo-azevedo/anime-edits-addon, with search: /edits/manifest.json. That addon is plain
 * files on GitHub Pages, which can't answer a search, so this does, and passes on everything else.
 */
const EDITS = 'https://ang3lo-azevedo.github.io/anime-edits-addon';
const FRESH_MS = 10 * 60 * 1000;
/** Entries of the row's dropdown that aren't an anime. */
const NOT_ANIME = ['All', 'Watch guides'];

export interface Edit {
  anime: string;
  meta: { id: string; type: string; name: string; description?: string };
}

const SEARCH = { type: 'anime', id: 'anime_edits_search', name: 'Anime Edits', extra: [{ name: 'search', isRequired: true }] };

let cached: { at: number; edits: Edit[] } | null = null;

/** null when the addon has no such file */
async function find(path: string) {
  const r = await fetch(`${EDITS}/${path}`, { signal: AbortSignal.timeout(8000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${path} ${r.status}`);
  return r.json();
}

async function read(path: string) {
  const found = await find(path);
  if (!found) throw new Error(`${path} is missing`);
  return found;
}

async function getEdits(): Promise<Edit[]> {
  if (cached && Date.now() - cached.at < FRESH_MS) return cached.edits;
  try {
    const list = (await read('manifest.json')) as { catalogs: { id: string; extra: { options: string[] }[] }[] };
    const names = list.catalogs.find((c) => c.id === 'anime_edits')!.extra[0].options.filter((a) => !NOT_ANIME.includes(a));
    const rows = await Promise.all(
      names.map(async (anime) => {
        const { metas } = (await read(`catalog/anime/anime_edits/genre=${encodeURIComponent(anime)}.json`)) as { metas: Edit['meta'][] };
        return metas.map((meta) => ({ anime, meta }));
      }),
    );
    cached = { at: Date.now(), edits: rows.flat() };
  } catch (e) {
    // GitHub is briefly unreachable: an older list beats none.
    if (!cached) throw e;
  }
  return cached!.edits;
}

interface Stream {
  url?: string;
  description?: string;
}

const limits = new Map<string, { at: number; limited: boolean }>();

/** Google stops a file for everyone, for about a day, when it was downloaded too often: it then sends a page instead. */
async function isLimited(url: string) {
  const known = limits.get(url);
  if (known && Date.now() - known.at < FRESH_MS) return known.limited;
  try {
    const r = await fetch(url, { headers: { Range: 'bytes=0-0', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(4000) });
    const limited = r.status !== 206 && /quota exceeded/i.test(await r.text());
    if (limits.size > 2000) limits.clear();
    limits.set(url, { at: Date.now(), limited });
    return limited;
  } catch {
    return false;
  }
}

/** Without the Google Drive files that can't play now; when there is nothing else, they stay and say so. */
export async function playable(streams: Stream[]) {
  const limited = await Promise.all(streams.map((s) => (s.url?.startsWith('https://drive.usercontent.google.com/') ? isLimited(s.url) : false)));
  const left = streams.filter((_, i) => !limited[i]);
  // Torrents need a debrid service or P2P, so they alone are not enough
  if (left.some((s) => s.url)) return left;
  return streams.map((s, i) => (limited[i] ? { ...s, description: `${s.description ?? ''}\n⛔ Over Google's limit now, try again later` } : s));
}

const words = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/** Every word has to start one in the edit, and at least one of them has to be in its name or its anime's. */
export function searchEdits(edits: Edit[], query: string) {
  const asked = words(query);
  if (!asked.length) return [];
  const joined = asked.join('');
  return edits
    .filter(({ anime, meta }) => {
      const title = words(`${anime} ${meta.name}`);
      const all = [...title, ...words(meta.description ?? '')];
      const starts = (list: string[]) => (word: string) => list.some((w) => w.startsWith(word));
      // "dragonball" and "onepiece" too
      return (joined.length > 3 && title.join('').includes(joined)) || (asked.some(starts(title)) && asked.every(starts(all)));
    })
    .map((e) => e.meta);
}

/** The edits' torrents, which their own addon leaves out for those without P2P or a debrid wrapper. */
export const editTorrents = async () => (await read('torrents/manifest.json')) as { idPrefixes: string[] };
export async function editTorrentStreams(id: string): Promise<object[]> {
  const found = (await find(`torrents/stream/series/${encodeURIComponent(id)}.json`)) as { streams?: object[] } | null;
  return found?.streams ?? [];
}

/** What /edits/<path> answers; null when there is no such page. `path` is still encoded. */
export async function edits(path: string) {
  if (path === 'manifest.json') {
    const addon = (await read(path)) as { catalogs: object[] };
    return { ...addon, catalogs: [...addon.catalogs, SEARCH] };
  }
  const m = path.match(/^(catalog|meta|stream)\/(\w+)\/([^/]+)(?:\/([^/]+))?\.json$/);
  if (!m) return null;
  const [, resource, type, id, more] = m;
  if (resource !== 'catalog') {
    const found = more ? null : await find(`${resource}/${type}/${encodeURIComponent(decodeURIComponent(id))}.json`);
    return found && resource === 'stream' ? { ...found, streams: await playable(found.streams) } : found;
  }
  const extra = new URLSearchParams((more ?? '').replace(/\+/g, '%2B').replace(/%3D/i, '='));
  // Each row is a single page
  if (Number(extra.get('skip') ?? 0) > 0) return { metas: [] };
  if (id === SEARCH.id) return extra.has('search') ? { metas: searchEdits(await getEdits(), extra.get('search')!) } : null;
  const genre = extra.get('genre');
  return find(`catalog/${type}/${encodeURIComponent(decodeURIComponent(id))}${genre ? `/genre=${encodeURIComponent(genre)}` : ''}.json`);
}
