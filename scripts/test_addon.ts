/**
 * Checks the addon against the site: for many sets of preferences, src/lib/addon.ts has to list
 * the same entries in the same order as the page does (lib/filter.ts). Also checks that links
 * survive a round trip and that the worker answers. Runs on every build:
 *     node scripts/test_addon.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { buildAddon, decodeOptions, DEFAULT_OPTIONS, encodeOptions, FILM, type AddonOptions, type AddonSource } from '../src/lib/addon.ts';
import { VERSION_SETS } from '../src/lib/versions.ts';

const source: AddonSource = JSON.parse(readFileSync(new URL('../public/stremio/source.json', import.meta.url), 'utf-8'));
const entries = new Map(source.sagas.flatMap((s) => s.nodes.flatMap((n) => n.groups.flatMap((g) => g.entries.map((e) => [e.id, e] as const)))));

const arcs = new Map(source.sagas.flatMap((s) => s.nodes.flatMap((n) => (n.season ? [[n.season, n.title.replace(/ Arc$/, '')] as const] : []))));
assert.equal(arcs.get(1), 'Romance Dawn');
assert.deepEqual([...arcs.keys()], [...arcs.keys()].map((_, i) => i + 1));
// What the site has apart from the arcs is a season too.
for (const s of source.sagas) for (const n of s.nodes) assert.equal(!!n.season, n.type !== 'upcoming', n.title);
const numberOf = (name: string) => [...arcs].find(([, title]) => title === name)![0];
// The librarySync helper sends season ratings to Trakt by this number.
const trakt = new Map(source.sagas.flatMap((s) => s.nodes.flatMap((n) => (n.season ? [[n.season, n.trakt] as const] : []))));
assert.deepEqual(['Romance Dawn', 'Skypiea', 'G-8', 'Movie 12: Film Z', 'Long Ring Long Land', 'Egghead', 'Elbaph'].map((n) => trakt.get(numberOf(n))), [1, 16, undefined, undefined, 17, 36, undefined]);
assert.deepEqual([...trakt.values()].filter(Boolean), [...Array(36)].map((_, i) => i + 1));

const cases: Partial<AddonOptions>[] = [{}];
for (const set of VERSION_SETS)
  for (const o of set.options) if (o.value !== set.default) cases.push({ versions: { [set.key]: o.value } });
for (const liveAction of ['safe', 'post-enies-lobby-arc', 'thriller-bark-arc', 'dressrosa-arc']) cases.push({ liveAction });
for (const x of ['liveAction', 'movies', 'specials', 'filler', 'original']) cases.push({ hidden: [x] });
cases.push(
  { canonOnly: true },
  { hideNonCanon: true },
  { seasons: 'saga' },
  { seasons: 'saga', splitFinalSaga: true },
  { seasons: 'saga', hidden: ['liveAction', 'specials'], versions: { fishman: 'hybrid' } },
  { rating: 'trakt', hideNames: true },
  { seasons: 'saga', canonOnly: true, splitFinalSaga: true, versions: { fishman: 'hybrid', wano: 'paced', egghead: 'kuma', adventures: 'original' } },
  { hidden: ['movies', 'filler'], liveAction: 'safe', versions: { fishman: 'onepace', strongworld: 'post-war', monsters: 'after', asl: 'skip' } },
  { hideNonCanon: true, hidden: ['liveAction'], versions: { adventures: 'both', scene491: 'skip', scene954: 'skip' } },
);

const store = new Map<string, string>();
const nothing = () => {};
const media = () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing });
const page = { classList: { toggle: nothing, add: nothing, remove: nothing }, style: {}, dataset: {}, setAttribute: nothing };
Object.assign(globalThis, {
  window: { matchMedia: media, addEventListener: nothing, location: { origin: '', pathname: '', search: '', hash: '' } },
  matchMedia: media,
  document: { documentElement: page, querySelector: () => null, addEventListener: nothing },
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: () => {}, removeItem: () => {} },
});
const vite = await createServer({ server: { middlewareMode: true, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
try {
  for (const partial of cases) {
    const o: AddonOptions = { ...DEFAULT_OPTIONS, ...partial, versions: { ...DEFAULT_OPTIONS.versions, ...partial.versions } };
    const link = encodeOptions(o);
    assert.deepEqual(decodeOptions(link), o, `round trip of "${link}"`);
    assert.match(link, /^[\w.~-]*$/);

    store.set(
      'op-prefs-v1',
      JSON.stringify({
        versions: o.versions,
        liveActionPlacement: o.liveAction,
        hiddenExtras: [...o.hidden, 'alternatives'],
        canonOnly: o.canonOnly,
        hideNonCanon: o.hideNonCanon,
        splitFinalSaga: o.splitFinalSaga,
      }),
    );
    vite.moduleGraph.invalidateAll();
    const { visibleSagas } = await vite.ssrLoadModule('/src/lib/filter.ts');
    const seen = new Set<string>();
    const videos: string[] = [];
    const films: string[] = [];
    const both: string[] = [];
    const titles: string[] = [];
    for (const saga of visibleSagas()) {
      const before = videos.length;
      const show = (id: string) => {
        const e = entries.get(id);
        for (const v of e?.videos ?? []) if (!seen.has(v.id)) seen.add(v.id), videos.push(v.id), both.push(v.id);
        if (e?.film && !seen.has(e.film.id)) seen.add(e.film.id), films.push(e.film.id), both.push(FILM + e.film.id);
      };
      for (const node of saga.nodes) {
        const ids = new Set(node.groups.flatMap((g: any) => g.episodes.map((e: any) => e.id)));
        const visit = (g: any) => {
          for (const e of g.episodes) {
            show(e.id);
            for (const c of node.groups) if (c.afterEpisode === e.id) visit(c);
          }
        };
        for (const g of node.groups) if (!g.afterEpisode || !ids.has(g.afterEpisode)) visit(g);
      }
      if (videos.length > before) titles.push(saga.title);
    }
    const files = buildAddon(source, o) as any;
    const meta = files['meta/series/opguide'].meta;
    const name = link || 'the defaults';
    assert.deepEqual(meta.videos.map((v: any) => v.id), videos, `episodes with ${name}`);
    assert.deepEqual(files['catalog/movie/opguide-films'].metas.map((f: any) => f.id), films, `films with ${name}`);
    if (o.seasons === 'saga') assert.deepEqual(meta.seasons.map((s: any) => s.name), titles, `seasons with ${name}`);
    else
      for (const s of meta.seasons) assert.deepEqual([s.name, s.trakt], [arcs.get(s.season), trakt.get(s.season)], `season ${s.season} with ${name}`);
    const places = meta.videos.map((v: any) => v.season * 1000 + v.episode);
    assert.deepEqual(places, [...new Set(places)].sort((a: any, b: any) => a - b), `numbering with ${name}`);
    assert.deepEqual([...new Set(meta.videos.map((v: any) => v.season))], meta.seasons.map((s: any) => s.season));
    // The worker's, with the films among the episodes
    const all = (buildAddon(source, o, true) as any)['meta/series/opguide'].meta;
    assert.deepEqual(all.videos.map((v: any) => v.id), both, `episodes and films with ${name}`);
    assert.deepEqual([...new Set(all.videos.map((v: any) => v.season))], all.seasons.map((s: any) => s.season));
    if (o.seasons === 'arc')
      for (const s of meta.seasons) assert.ok(all.seasons.some((x: any) => x.season === s.season && x.name === s.name), `${s.name} keeps its number`);
    if (!link) assert.ok(all.seasons.every((s: any) => s.poster), all.seasons.filter((s: any) => !s.poster).map((s: any) => s.name).join());
    if (o.hideNames) assert.ok(meta.videos.every((v: any) => !v.title.includes(' - ')));
    if (process.argv.includes('-v')) console.log(`${name}: ${videos.length} episodes, ${films.length} films, ${titles.length} seasons`);
  }
} finally {
  await vite.close();
}

assert.deepEqual(decodeOptions('nonsense~live.moon~hide.everything~fishman.x~g8.x'), DEFAULT_OPTIONS);
const posters = (link: string) => {
  const { seasons } = (buildAddon(source, decodeOptions(link)) as any)['meta/series/opguide'].meta;
  return (name: string): string => seasons.find((s: any) => s.name === name).poster;
};
for (const [link, name, picture] of [
  ['', 'Return to Sabaody', 'fish_man_island_log'],
  ['', 'Fish-Man Island', 'fish_man_island_log'],
  ['fishman.hybrid', 'Fish-Man Island', 'fish_man_island_log'],
  ['fishman.onepace', 'Fish-Man Island', 'poster-s26'],
  ['fishman.onepace', 'Return to Sabaody', 'poster-s25'],
  ['sagas', 'Fish-Man Island Saga', 'fish_man_island_log'],
  ['sagas~fishman.onepace', 'Fish-Man Island Saga', 'poster-s26'],
  ['', 'The Adventures of the Straw Hats', 'poster-s_STRAW'],
  ['adventures.both', 'The Adventures of the Straw Hats', 'poster-s_STRAW'],
  ['adventures.original', 'The Adventures of the Straw Hats', 'straw_hats_original'],
  ['', 'G-8', 'marine_base_g_8'],
  ['g8.original', 'G-8', 'g8_original'],
  ['', 'Wano Country', 'poster-s32'],
  ['wano.paced', 'Wano Country', 'poster_onig'],
  ['', 'Egghead', 'poster-s33'],
  ['egghead.kuma', 'Egghead', 'poster_shaved'],
  ['sagas~split~egghead.kuma', 'Egghead', 'poster_shaved'],
])
  assert.ok(posters(link)(name)?.includes(`/${picture}.`), `poster of ${name} with "${link}": ${posters(link)(name)}`);

const { default: worker } = await import('../worker/index.ts');
globalThis.fetch = async () => new Response(JSON.stringify(source));
const ask = (path: string) => worker.fetch(new Request(`https://x.test${path}`));
assert.equal(((await (await ask('/manifest.json')).json()) as any).name, 'One Pace Viewing Guide');
assert.equal(((await (await ask('/hide.movies/catalog/movie/opguide-films.json')).json()) as any).metas.some((f: any) => /Movie/.test(f.name)), false);
assert.ok(((await (await ask('/canon/meta/series/opguide.json')).json()) as any).meta.videos.length > 400);
const file = (filename: string) => ({ behaviorHints: { filename } });
const torrent1 = { infoHash: 'AB', fileIdx: 1, ...file('One Piece Film Z.mkv') };
const torrent2 = { infoHash: 'cd', ...file('[x] One Piece Movie 12 (2012).mkv') };
globalThis.fetch = async (url: any) =>
  new Response(JSON.stringify(/source\.json$/.test(String(url)) ? source : { streams: /torrentio/.test(String(url)) ? [torrent1, { url: 'x' }] : [{ ...torrent1, infoHash: 'ab', fileIdx: 2 }, torrent2, { infoHash: 'ef', ...file('One Piece Movie 11.mkv') }] }));
assert.deepEqual(await (await ask('/fishman.hybrid/stream/series/opfilm_tt2375379.json')).json(), { streams: [{ ...torrent1, infoHash: 'ab', fileIdx: 2 }, torrent2] });
// The edits' torrents and the films', for P2P
globalThis.fetch = async (url: any) =>
  /\/torrents\/manifest/.test(String(url)) ? new Response('{"idPrefixes":["nr_"]}')
    : /\/torrents\/stream\/series\/nr_1\.json$/.test(String(url)) ? new Response('{"streams":[{"infoHash":"aa"}]}')
      : new Response('', { status: 404 });
assert.deepEqual(((await (await ask('/torrents/manifest.json')).json()) as any).resources[0].idPrefixes, ['opfilm_', 'nr_']);
assert.deepEqual(await (await ask('/torrents/stream/series/nr_1.json')).json(), { streams: [{ infoHash: 'aa' }] });
assert.deepEqual(await (await ask('/torrents/stream/series/nr_2.json')).json(), { streams: [] });
assert.equal(((await (await ask('/torrents/stream/series/opfilm_tt2375379.json')).json()) as any).streams.length, 2);
assert.deepEqual(await (await ask('/torrents/stream/series/opfilm_tt0111161.json')).json(), { streams: [] });
assert.equal((await ask('/torrents/x.json')).status, 404);
// One Pace's torrents: a file in a pack by its real name, or not at all
const pack = 'cdab4a928dbbff643bbe5531f216eb36a60c85af';
const given = (infoHash: string, fileIdx?: number, videoSize?: number) => ({ infoHash, ...(fileIdx !== undefined && { fileIdx }), behaviorHints: { filename: 'tidy.mkv', videoSize } });
globalThis.fetch = async (url: any) =>
  new Response(JSON.stringify(/torrentinfo/.test(String(url)) ? { data: /hash=new/.test(String(url)) ? { files: [{ name: 'a/b.mkv', size: 5 }, { name: 'a/c.mkv', size: 6 }] } : null } : { streams: [given(pack, 0), given('one'), given('new', 1, 6), given('gone', 1, 6), { externalUrl: 'x' }] }));
assert.deepEqual(
  ((await (await ask('/onepace/stream/series/RO_1.json')).json()) as any).streams.map((s: any) => s.behaviorHints.filename),
  ['[One Pace][1] Romance Dawn 01 [1080p][E5F09F49].mkv', 'tidy.mkv', 'c.mkv'],
);
assert.equal((await ask('/onepace/stream/series/tt1%3A1.json')).status, 404);
for (const bad of ['/stream/series/opfilm_tt0111161.json', '/stream/movie/tt2375379.json', '/', '/x', '/meta/series/other.json', '/%E0%A4%A']) assert.ok((await ask(bad)).status >= 400, bad);

const rows: Record<string, [string, string, string][]> = {
  'One Piece': [['opguide', 'One Pace Viewing Guide', 'One Pace and the specials.'], ['funpace', 'Fun Pace', "One Piece's filler arcs."]],
  Naruto: [['narutoguide', 'Naruto Watch Guide', 'Naruto without filler.'], ['narutorecut', 'NaruCannon Recut', 'All of Naruto and Shippuden.']],
  'Dragon Ball': [['dragonballguide', 'Dragon Ball Watch Guide', 'The films, Super and Daima.']],
};
globalThis.fetch = async (url: any) => {
  const genre = decodeURIComponent(String(url)).match(/genre=(.+)\.json$/)?.[1];
  if (/\/(meta|stream)\//.test(String(url))) return String(url).endsWith('/anime-edits-addon/stream/series/nr_1%3A2.json') ? new Response('{"streams":[1]}') : new Response('', { status: 404 });
  if (genre && !rows[genre]) return new Response('', { status: 404 });
  if (genre) return new Response(JSON.stringify({ metas: rows[genre].map(([id, name, description]) => ({ id, type: 'series', name, description })) }));
  return new Response(JSON.stringify({ catalogs: [{ id: 'anime_edits', extra: [{ name: 'genre', options: ['All', 'Watch guides', ...Object.keys(rows)] }] }] }));
};
const listed = ((await (await ask('/edits/manifest.json')).json()) as any).catalogs.map((c: any) => c.id);
assert.deepEqual(listed, ['anime_edits', 'anime_edits_search']);
for (const id of ['nr_1:2', 'nr_1%3A2']) assert.deepEqual(await (await ask(`/edits/stream/series/${id}.json`)).json(), { streams: [1] }, id);
const genre = async (extra: string) => ((await (await ask(`/edits/catalog/anime/anime_edits/${extra}.json`)).json()) as any).metas.length;
assert.equal(await genre('genre=One%20Piece'), 2);
assert.equal(await genre('genre=One%20Piece&skip=2'), 0);
for (const [query, ids] of Object.entries({
  naruto: ['narutoguide', 'narutorecut'],
  'Naruto Shippūden': ['narutorecut'],
  'one piece': ['opguide', 'funpace'],
  dragonball: ['dragonballguide'],
  'dragon ball sup': ['dragonballguide'],
  'watch guide': ['narutoguide', 'dragonballguide'],
  'breaking bad': [],
  filler: [],
  'a&b=c?': [],
  '!': [],
})) {
  const found = (await (await ask(`/edits/catalog/anime/anime_edits_search/search=${encodeURIComponent(query)}.json`)).json()) as any;
  assert.deepEqual(found.metas.map((x: any) => x.id), ids, `search for "${query}"`);
}
for (const bad of ['/edits/', '/edits/x', '/edits/shows/naruto.json', '/edits/meta/series/other.json', '/edits/catalog/anime/anime_edits/genre=Other.json', '/edits/catalog/anime/anime_edits_search.json']) assert.equal((await ask(bad)).status, 404, bad);
const drive = (id: string) => ({ url: `https://drive.usercontent.google.com/download?id=${id}`, description: id });
globalThis.fetch = async (url: any) => (/id=over/.test(String(url)) ? new Response('<title>Google Drive - Quota exceeded</title>') : new Response('x', { status: 206 }));
const { playable } = await import('../worker/edits.ts');
const pixeldrain = { url: 'https://pixeldrain.net/x', description: 'p' };
const torrent = { description: 't' };
assert.deepEqual(await playable([drive('over1'), drive('fine'), pixeldrain]), [drive('fine'), pixeldrain]);
const only = await playable([drive('over2'), torrent]);
assert.match(only[0].description!, /limit/);
assert.deepEqual(only[1], torrent);
console.log(`Addon preferences OK (${cases.length} sets match the site)`);
process.exit(0);
