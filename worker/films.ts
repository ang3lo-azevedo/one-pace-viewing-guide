/**
 * Streams for the films among the guide's episodes. Opened as an episode, other addons would look for
 * an episode, so these ask public torrent addons for the film. They need a debrid service or P2P.
 */
const SOURCES = ['https://meteorfortheweebs.midnightignite.me', 'https://cometfortheweebs.midnightignite.me', 'https://torrentio.strem.fun', 'https://torrentsdb.com'];
/** What a film's file is called: in packs the sources sometimes name another film's file, or an episode. */
const NAMES: Record<string, RegExp> = {
  tt0832449: named(2, 'clockwork|ne[jz]i'),
  tt1006926: named(4, 'dead.?end'),
  tt1018764: named(6, 'omatsuri'),
  tt30475122: /mercies|damnation|monsters|sanj[ou]+.hiry/i,
  tt1865467: named(11, 'hat.chase|mugiwara.chase'),
  tt1485763: named(10, 'strong.?world'),
  tt5098548: /3d.?2y/i,
  tt3354344: /(episode|ep).of.luff?y|hand.island/i,
  tt15711758: /glorious/i,
  tt2375379: named(12, 'film.?z(?![a-z])'),
  tt6609162: /nebulandia/i,
  tt6425816: /heart.of.gold/i,
  tt5251328: named(13, 'film.?gold'),
  tt9430698: named(14, 'stampede'),
  tt16183464: named(15, 'film.?red|one.piece.red'),
  tt41295042: /heroines/i,
};
function named(number: number, words: string) {
  return new RegExp(`${words}|(movie|film)s?[^a-z0-9]*0?${number}(?![0-9])`, 'i');
}
const FRESH_MS = 30 * 60 * 1000;
const MOST = 80;

interface Torrent {
  name?: string;
  title?: string;
  description?: string;
  infoHash?: string;
  fileIdx?: number;
  sources?: string[];
  behaviorHints?: { filename?: string };
}

const cached = new Map<string, { at: number; streams: Torrent[] }>();

/** `id` is an IMDb id of a film in the guide. */
export async function filmStreams(id: string): Promise<Torrent[]> {
  const known = cached.get(id);
  if (known && Date.now() - known.at < FRESH_MS) return known.streams;
  const answers = await Promise.allSettled(
    SOURCES.map(async (addon) => {
      const r = await fetch(`${addon}/stream/movie/${id}.json`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`${addon} ${r.status}`);
      return ((await r.json()) as { streams?: Torrent[] }).streams ?? [];
    }),
  );
  const lists = answers.flatMap((a) => (a.status === 'fulfilled' ? [a.value] : []));
  const found = new Map<string, Torrent>();
  // A turn each, as they sort by quality or seeders
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++)
    for (const s of lists.flatMap((l) => l[i] ?? [])) {
      const hash = s.infoHash?.toLowerCase();
      const name = s.behaviorHints?.filename ?? s.title ?? s.description ?? '';
      const right = (NAMES[id]?.test(name) ?? true) && !/episode.0(?![0-9])|\.(ass|srt|sub|idx|mka)$/i.test(name);
      if (hash && right && !found.has(hash)) found.set(hash, s);
    }
  const streams = [...found.values()].slice(0, MOST);
  if (streams.length) cached.set(id, { at: Date.now(), streams });
  else if (known) return known.streams;
  else if (answers.every((a) => a.status === 'rejected')) throw new Error('no source answered');
  return streams;
}
