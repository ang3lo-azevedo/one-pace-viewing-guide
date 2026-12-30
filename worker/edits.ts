/**
 * Search for the Anime Edits row of github.com/ang3lo-azevedo/AIOStreams-config: /edits/manifest.json.
 * That row is plain files on GitHub, which can't answer a search, so this reads them and does.
 */
const EDITS = 'https://raw.githubusercontent.com/ang3lo-azevedo/AIOStreams-config/main/anime-edits';
const FRESH_MS = 10 * 60 * 1000;
/** Entries of the row's dropdown that aren't an anime. */
const NOT_ANIME = ['All', 'Watch guides'];

export interface Edit {
  anime: string;
  meta: { id: string; type: string; name: string; description?: string };
}

export const manifest = {
  id: 'io.github.ang3lo-azevedo.anime-edits-search',
  version: '1.0.0',
  name: 'Anime Edits Search',
  description: "Finds the watch guides and fan edits of the Anime Edits row. Needs the edits' own addons for their pages and streams.",
  types: ['anime'],
  resources: ['catalog'],
  catalogs: [{ type: 'anime', id: 'anime_edits_search', name: 'Anime Edits', extra: [{ name: 'search', isRequired: true }] }],
};

let cached: { at: number; edits: Edit[] } | null = null;

async function read(path: string) {
  const r = await fetch(`${EDITS}/${path}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${path} ${r.status}`);
  return r.json();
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
  if (path === 'manifest.json') return manifest;
  const m = path.match(/^catalog\/anime\/anime_edits_search\/(.+)\.json$/);
  if (!m) return null;
  const extra = new URLSearchParams(m[1].replace(/\+/g, '%2B').replace(/%3D/i, '='));
  if (Number(extra.get('skip') ?? 0) > 0) return { metas: [] };
  return { metas: searchEdits(await getEdits(), extra.get('search') ?? '') };
}
