/**
 * The One Pace addon's torrents, for a debrid wrapper: /onepace/manifest.json. That addon names files
 * its own way, while StremThru's wrapper finds a file only by its real name and else plays the largest
 * one, so another episode. This gives the real names, and leaves out a file whose name is not known.
 */
import { FILES } from './onepace-files.ts';

const ADDON = 'https://onepace.e6ip.com';
const FILE_LIST = 'https://api.torbox.app/v1/api/torrents/torrentinfo?timeout=8&hash=';

interface Torrent {
  infoHash?: string;
  /** Missing when the torrent is a single file. */
  fileIdx?: number | null;
  behaviorHints?: { filename?: string; videoSize?: number };
}

export const MANIFEST = {
  id: 'io.github.ang3lo-azevedo.one-pace-torrents',
  version: '1.0.0',
  name: 'One Pace torrents',
  description: "The One Pace addon's torrents with the files' real names, for debrid wrappers.",
  types: ['series'],
  resources: [{ name: 'stream', types: ['series'], idPrefixes: ['pp_', 'ONIG', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'] }],
  catalogs: [],
};

/** For torrents newer than the list; the size has to be right too. */
async function lookUp(hash: string, size?: number) {
  try {
    const r = await fetch(FILE_LIST + hash, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(9000) });
    const { data } = (await r.json()) as { data?: { files?: { name: string; size: number }[] } | null };
    const same = (data?.files ?? []).filter((f) => f.size === size);
    return same.length === 1 ? same[0].name.split('/').pop() : undefined;
  } catch {
    return undefined;
  }
}

export async function onePaceStreams(id: string): Promise<Torrent[]> {
  const r = await fetch(`${ADDON}/stream/series/${encodeURIComponent(id)}.json`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`One Pace addon ${r.status}`);
  const { streams = [] } = (await r.json()) as { streams?: Torrent[] };
  const named = await Promise.all(
    streams.map(async (s) => {
      if (!s.infoHash) return null;
      if (s.fileIdx == null) return s;
      const hash = s.infoHash.toLowerCase();
      const filename = FILES[hash]?.[s.fileIdx] ?? (await lookUp(hash, s.behaviorHints?.videoSize));
      return filename ? { ...s, behaviorHints: { ...s.behaviorHints, filename } } : null;
    }),
  );
  return named.filter((s) => s !== null);
}
