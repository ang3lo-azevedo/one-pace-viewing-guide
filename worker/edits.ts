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

/** What /edits/<path> answers; null when there is no such page. `path` is still encoded. */
export async function edits(path: string) {
  if (path === 'manifest.json') {
    const addon = (await read(path)) as { catalogs: object[] };
    return { ...addon, catalogs: [...addon.catalogs, SEARCH] };
  }
  const m = path.match(/^(catalog|meta|stream)\/(\w+)\/([^/]+)(?:\/([^/]+))?\.json$/);
  if (!m) return null;
  const [, resource, type, id, more] = m;
  if (resource !== 'catalog') return more ? null : find(`${resource}/${type}/${encodeURIComponent(decodeURIComponent(id))}.json`);
  const extra = new URLSearchParams((more ?? '').replace(/\+/g, '%2B').replace(/%3D/i, '='));
  // Each row is a single page
  if (Number(extra.get('skip') ?? 0) > 0) return { metas: [] };
  if (id === SEARCH.id) return extra.has('search') ? { metas: searchEdits(await getEdits(), extra.get('search')!) } : null;
  const genre = extra.get('genre');
  return find(`catalog/${type}/${encodeURIComponent(decodeURIComponent(id))}${genre ? `/genre=${encodeURIComponent(genre)}` : ''}.json`);
}
