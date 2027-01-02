/**
 * The guide's addon with your preferences: /<preferences>/manifest.json, or /manifest.json for
 * the defaults. It keeps nothing: the preferences are in the link, and the episodes come from
 * the site, so it follows every update of the guide. Runs on Cloudflare Workers, or anywhere
 * that serves a fetch handler. See "Addon with your preferences" in README.md.
 * /edits/, /onepace/ and /torrents/ are other addons, see edits.ts and onepace.ts.
 */
import { buildAddon, decodeOptions, FILM, filmsOf, type AddonSource } from '../src/lib/addon.ts';
import { edits, editTorrents, editTorrentStreams } from './edits.ts';
import { filmStreams } from './films.ts';
import { MANIFEST, onePaceStreams } from './onepace.ts';

const SOURCE = 'https://ang3lo-azevedo.github.io/one-pace-viewing-guide/stremio/source.json';
const FRESH_MS = 10 * 60 * 1000;

let cached: { at: number; source: AddonSource } | null = null;

async function getSource(): Promise<AddonSource> {
  if (cached && Date.now() - cached.at < FRESH_MS) return cached.source;
  try {
    const r = await fetch(SOURCE, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`source ${r.status}`);
    cached = { at: Date.now(), source: (await r.json()) as AddonSource };
  } catch (e) {
    // The site is briefly unreachable: an older list beats none.
    if (!cached) throw e;
  }
  return cached!.source;
}

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
const json = (body: unknown, status = 200, maxAge = 0) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store' },
  });

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method not allowed' }, 405);
    const page = new URL(request.url).pathname;
    let path: string;
    try {
      path = decodeURIComponent(page);
    } catch {
      return json({ error: 'bad path' }, 400);
    }
    if (page.startsWith('/edits/'))
      try {
        const body = await edits(page.slice('/edits/'.length));
        // Apps read the name and icon from the manifest, so changes to it should show soon
        return body ? json(body, 200, page.endsWith('/manifest.json') ? 60 : page.startsWith('/edits/stream/') ? 300 : 3600) : json({ error: 'not found' }, 404);
      } catch {
        return json({ error: 'the edits could not be read, try again later' }, 502);
      }
    if (page === '/onepace/manifest.json') return json(MANIFEST, 200, 3600);
    const episode = path.match(/^\/onepace\/stream\/series\/([A-Za-z]\w{1,40})\.json$/)?.[1];
    if (episode)
      try {
        return json({ streams: await onePaceStreams(episode) }, 200, 1800);
      } catch {
        return json({ error: 'the One Pace addon could not be read, try again later' }, 502);
      }
    if (path.startsWith('/onepace/')) return json({ error: 'not found' }, 404);
    // For P2P without a debrid service: the torrents of the edits and of the guide's films
    if (page === '/torrents/manifest.json' || page.startsWith('/torrents/stream/series/'))
      try {
        if (page === '/torrents/manifest.json') {
          const resources = [{ name: 'stream', types: ['series'], idPrefixes: [FILM, ...(await editTorrents()).idPrefixes] }];
          const about = { name: 'Anime Edits P2P', description: "Torrents of the anime edits and of the One Pace guide's films." };
          return json({ id: 'io.github.ang3lo-azevedo.anime-edits-p2p', version: '1.0.0', ...about, types: ['series'], resources, catalogs: [] }, 200, 3600);
        }
        const id = path.match(/^\/torrents\/stream\/series\/([^/]+)\.json$/)?.[1] ?? '';
        const film = id.startsWith(FILM) ? id.slice(FILM.length) : '';
        if (film && !filmsOf(await getSource()).has(film)) return json({ streams: [] }, 200, 300);
        return json({ streams: film ? await filmStreams(film) : await editTorrentStreams(id) }, 200, 1800);
      } catch {
        return json({ error: 'the torrents could not be read, try again later' }, 502);
      }
    if (path.startsWith('/torrents/')) return json({ error: 'not found' }, 404);
    const m = path.match(/^(?:\/([^/]{1,300}))?\/(manifest|(?:catalog|meta|stream)\/.+)\.json$/);
    if (!m) return json({ error: 'not found' }, 404);
    try {
      const source = await getSource();
      if (m[2].startsWith('stream/')) {
        const film = m[2].split(`stream/series/${FILM}`)[1];
        return film && filmsOf(source).has(film) ? json({ streams: await filmStreams(film) }, 200, 1800) : json({ error: 'not found' }, 404);
      }
      const body = buildAddon(source, decodeOptions(m[1] ?? ''), true)[m[2]];
      return body ? json(body, 200, 3600) : json({ error: 'not found' }, 404);
    } catch {
      return json({ error: 'the guide could not be read, try again later' }, 502);
    }
  },
};
