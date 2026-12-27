import { extraCategory, flatEpisodes, guide, splitTitle, type FlatEpisode } from './guide';
import { animeMinutes, fmtDate, fmtDateRange, fmtHours, fmtSpan, minutesOf, stats } from './stats';
import { myRatings } from './myRatings';
import { isWatched, progress } from '../store/progress';
import { LOG_ARC_KEYS, trakt } from '../store/trakt';
import { prefs } from '../store/prefs';
import type { GuideNode } from '../types';

const HASH_PREFIX = '#share=';

export interface ShareOptions {
  /** Watched & paused episodes. */
  progress: boolean;
  /** Watch dates/timestamps (only applies when progress is shared). */
  dates: boolean;
  /** Episode & arc ratings + tier list. */
  ratings: boolean;
  /** Guide preferences (versions, filters & goal). */
  prefs: boolean;
}

export const DEFAULT_SHARE_OPTIONS: ShareOptions = {
  progress: true,
  dates: true,
  ratings: true,
  prefs: true,
};

export interface SharedSnapshot {
  v: 1;
  /** Optional display name. */
  n?: string;
  /** Snapshot creation time (unix seconds). */
  at: number;
  /** Watched episode id -> unix seconds (0 when watch time is unknown). */
  w: Record<string, number>;
  /** Paused episodes with part 1 watched: id -> unix seconds. */
  h?: Record<string, number>;
  /** Trakt ratings: episode id or "season:<trakt id>" -> 1-10. */
  r?: Record<string, number>;
  /** Selection & journey settings so the recipient sees the same scope/versions. */
  p?: {
    canonOnly?: boolean;
    hideNonCanon?: boolean;
    hiddenExtras?: string[];
    versions?: Record<string, string>;
    liveActionPlacement?: string;
    splitFinalSaga?: boolean;
    goalDate?: string | null;
    goalName?: string | null;
    goalScope?: 'canon' | 'all';
  };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64: string): Uint8Array {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function compress(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  if (typeof CompressionStream !== 'undefined') {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    void writer.write(bytes);
    void writer.close();
    const out = new Uint8Array(await new Response(cs.readable).arrayBuffer());
    return `z:${bytesToBase64Url(out)}`;
  }
  return `j:${bytesToBase64Url(bytes)}`;
}

async function decompress(encoded: string): Promise<string> {
  if (encoded.startsWith('z:')) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Browser cannot read compressed share links.');
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    const raw = base64UrlToBytes(encoded.slice(2));
    void writer.write(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
    void writer.close();
    return new Response(ds.readable).text();
  }
  if (encoded.startsWith('j:')) {
    return new TextDecoder().decode(base64UrlToBytes(encoded.slice(2)));
  }
  throw new Error('Unknown share format.');
}

/** Build the current user's shareable snapshot object. */
export function buildSnapshot(name?: string, opts: ShareOptions = DEFAULT_SHARE_OPTIONS): SharedSnapshot {
  const w: Record<string, number> = {};
  const h: Record<string, number> = {};
  if (opts.progress) {
    for (const [id, t] of Object.entries(progress.watched)) w[id] = opts.dates && t > 1 ? Math.floor(t / 1000) : 0;
    for (const [id, t] of Object.entries(progress.half)) if (typeof t === 'number' && t > 1) h[id] = opts.dates ? Math.floor(t / 1000) : 0;
  }

  const r: Record<string, number> = {};
  if (opts.ratings) {
    for (const [k, v] of Object.entries(trakt.myRatings)) if (typeof v === 'number' && v > 0 && v <= 10) r[k] = v;
  }

  const trimmed = name?.trim();
  return {
    v: 1,
    ...(trimmed ? { n: trimmed.slice(0, 40) } : {}),
    at: Math.floor(Date.now() / 1000),
    w,
    ...(Object.keys(h).length ? { h } : {}),
    ...(Object.keys(r).length ? { r } : {}),
    ...(opts.prefs
      ? {
          p: {
            canonOnly: prefs.canonOnly,
            hideNonCanon: prefs.hideNonCanon,
            hiddenExtras: [...prefs.hiddenExtras],
            versions: { ...prefs.versions },
            liveActionPlacement: prefs.liveActionPlacement,
            splitFinalSaga: prefs.splitFinalSaga,
            goalDate: prefs.goalDate,
            goalName: prefs.goalName,
            goalScope: prefs.goalScope,
          },
        }
      : {}),
  };
}

/** Encode the current snapshot into a shareable URL fragment link. */
export async function buildShareUrl(name?: string, opts: ShareOptions = DEFAULT_SHARE_OPTIONS): Promise<string> {
  const snap = buildSnapshot(name, opts);
  const encoded = await compress(JSON.stringify(snap));
  return `${window.location.origin}${window.location.pathname}${HASH_PREFIX}${encoded}`;
}

/** Validate and normalize a parsed snapshot object from JSON. */
export function parseSnapshotText(raw: string): SharedSnapshot | null {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.v !== 1 || typeof parsed.w !== 'object' || parsed.w === null || Array.isArray(parsed.w)) return null;
    const w: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed.w)) if (typeof k === 'string' && typeof v === 'number' && Number.isFinite(v)) w[k] = v;
    const h: Record<string, number> = {};
    if (parsed.h && typeof parsed.h === 'object' && !Array.isArray(parsed.h))
      for (const [k, v] of Object.entries(parsed.h)) if (typeof k === 'string' && typeof v === 'number' && Number.isFinite(v)) h[k] = v;
    const r: Record<string, number> = {};
    if (parsed.r && typeof parsed.r === 'object' && !Array.isArray(parsed.r))
      for (const [k, v] of Object.entries(parsed.r))
        if (typeof k === 'string' && typeof v === 'number' && v > 0 && v <= 10) r[k] = v;
    return {
      v: 1,
      n: typeof parsed.n === 'string' ? parsed.n.slice(0, 40) : undefined,
      at: typeof parsed.at === 'number' ? parsed.at : Math.floor(Date.now() / 1000),
      w,
      h: Object.keys(h).length ? h : undefined,
      r: Object.keys(r).length ? r : undefined,
      p: parsed.p && typeof parsed.p === 'object' ? parsed.p : undefined,
    };
  } catch {
    return null;
  }
}

/** Decode a `#share=...` link from the current URL hash, or return null if absent/invalid. */
export async function readShareFromHash(): Promise<SharedSnapshot | null> {
  const hash = window.location.hash;
  if (!hash.startsWith(HASH_PREFIX)) return null;
  try {
    return parseSnapshotText(await decompress(hash.slice(HASH_PREFIX.length)));
  } catch {
    return null;
  }
}

export function clearShareHash() {
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}

/** Convert a SharedSnapshot into a standard progress export JSON (compatible with Progress -> Import). */
export function snapshotToExportJSON(snap: SharedSnapshot): string {
  const watchedAt: Record<string, number> = {};
  for (const [id, sec] of Object.entries(snap.w)) watchedAt[id] = sec > 0 ? sec * 1000 : 1;
  const half: Record<string, number> = {};
  for (const [id, sec] of Object.entries(snap.h ?? {})) half[id] = sec * 1000;
  return JSON.stringify(
    {
      app: 'one-pace-viewing-guide',
      version: 2,
      watched: Object.keys(watchedAt),
      watchedAt,
      half,
      ...(snap.r && Object.keys(snap.r).length ? { ratings: snap.r } : {}),
      ...(snap.p ? { prefs: snap.p } : {}),
    },
    null,
    2,
  );
}

const TIERS = [
  { label: 'S', min: 9, color: '#ff7f7f' },
  { label: 'A', min: 8, color: '#ffbf7f' },
  { label: 'B', min: 7, color: '#ffdf7f' },
  { label: 'C', min: 6, color: '#d8f07a' },
  { label: 'D', min: 0, color: '#9fd8a8' },
];

function weighted(list: FlatEpisode[], getRating: (f: FlatEpisode) => number | undefined) {
  let sum = 0;
  let min = 0;
  let count = 0;
  for (const f of list) {
    const r = getRating(f);
    if (!r) continue;
    const m = minutesOf(f);
    sum += r * m;
    min += m;
    count++;
  }
  return min ? { avg: sum / min, min, count } : null;
}

/** Compute read-only stats & tier list for any SharedSnapshot without touching local state. */
export function computeSnapshotStats(snap: SharedSnapshot) {
  const watchedSet = new Set(Object.keys(snap.w));
  const ratings = snap.r ?? {};
  const own = (f: FlatEpisode) => ratings[f.ep.id];

  let canonWatched = 0;
  let canonTotal = 0;
  let canonMinDone = 0;
  let canonMinTotal = 0;
  let totalWatched = 0;
  let totalEntries = 0;
  let minDone = 0;
  let minTotal = 0;
  let onePaceWatched = 0;
  let onePaceTotal = 0;
  let first = Infinity;
  let last = 0;

  const animeSeen = new Set<number>();
  const chaptersSeen = new Set<number>();
  const parseNums = (text: string | null) => {
    if (!text) return [] as number[];
    const out: number[] = [];
    for (const part of text.replace(/[–—]/g, '-').split(/[,/]/)) {
      const p = part.trim();
      const range = p.match(/^(\d+)\s*-\s*(\d+)$/);
      if (range) {
        const a = +range[1];
        const b = +range[2];
        if (b >= a && b - a < 80) for (let n = a; n <= b; n++) out.push(n);
      } else if (/^\d+$/.test(p)) out.push(+p);
    }
    return out;
  };
  let canonMinSeen = 0;

  for (const f of flatEpisodes) {
    const isAlt = f.group.isAlternative || f.node.isAlternative;
    const done = watchedSet.has(f.ep.id);
    const t = snap.w[f.ep.id];
    if (done && t && t > 0) {
      const ms = t * 1000;
      if (ms < first) first = ms;
      if (ms > last) last = ms;
    }
    if (/\/watch#[a-z0-9-]+-\d+$/.test(f.ep.links.onepace ?? '')) {
      onePaceTotal++;
      if (done) onePaceWatched++;
    }
    if (isAlt) continue;
    const min = minutesOf(f);
    totalEntries++;
    minTotal += min;
    if (done) {
      totalWatched++;
      minDone += min;
    }
    if (f.ep.canon) {
      canonTotal++;
      canonMinTotal += min;
      if (done) {
        canonWatched++;
        canonMinDone += min;
        canonMinSeen += min;
        for (const n of parseNums(f.ep.anime)) animeSeen.add(n);
        for (const n of parseNums(f.ep.chapters)) chaptersSeen.add(n);
      }
    }
  }
  const savedSoFarMin = Math.max(0, animeMinutes(animeSeen) - canonMinSeen);

  for (const [id, sec] of Object.entries(snap.h ?? {})) {
    if (!watchedSet.has(id) && sec > 0) {
      const ms = sec * 1000;
      if (ms < first) first = ms;
      if (ms > last) last = ms;
    }
  }

  const islands = guide.sagas.flatMap((s) =>
    s.nodes.filter((n) => n.type === 'arc' && n.groups.some((g) => g.episodes.some((e) => e.canon))),
  );
  const arcDone = (n: GuideNode) => {
    const c = n.groups.flatMap((g) => g.episodes).filter((e) => e.canon);
    return c.length > 0 && c.every((e) => watchedSet.has(e.id));
  };
  const islandsConquered = islands.filter(arcDone).length;
  const sagasConquered = guide.sagas.filter((s) => {
    const c = s.nodes.flatMap((n) => n.groups.flatMap((g) => g.episodes)).filter((e) => e.canon);
    return c.length > 0 && c.every((e) => watchedSet.has(e.id));
  }).length;

  // Unique rated episodes for show rating (same dedupe as myRatings.ts).
  const seen = new Set<string>();
  const unique = flatEpisodes.filter((f) => {
    if (f.group.isAlternative && !own(f)) return false;
    const key = f.ep.traktEpisode ? `e${f.ep.traktEpisode.trakt}` : f.group.isAlternative ? `t${f.ep.title}` : f.ep.id;
    const alt = `t${f.ep.title}`;
    if (seen.has(key) || seen.has(alt)) return false;
    seen.add(key);
    seen.add(alt);
    return true;
  });
  const show = weighted(unique, own);
  const community = weighted(unique.filter((f) => own(f)), (f) => f.ep.traktRating ?? undefined);

  const byArc = new Map<string, { node: GuideNode; main: FlatEpisode[]; all: FlatEpisode[] }>();
  for (const f of flatEpisodes) {
    if (f.node.type !== 'arc' || f.node.isAlternative) continue;
    const a = byArc.get(f.node.uid) ?? { node: f.node, main: [], all: [] };
    a.all.push(f);
    if (extraCategory(f.group, f.node) == null) a.main.push(f);
    byArc.set(f.node.uid, a);
  }
  const arcKey = (n: GuideNode) => {
    const logMode = snap.p?.versions?.fishman ? snap.p.versions.fishman !== 'onepace' : false;
    return logMode && n.id in LOG_ARC_KEYS
      ? LOG_ARC_KEYS[n.id]
      : n.traktSeason?.trakt
        ? `season:${n.traktSeason.trakt}`
        : null;
  };
  const arcs: { node: GuideNode; rating: number; count: number; avg: number | null }[] = [];
  for (const { node, main, all } of byArc.values()) {
    const k = arcKey(node);
    const season = k ? ratings[k] : undefined;
    if (!season) continue;
    const fromEps = weighted(main, own) ?? weighted(all, own);
    arcs.push({ node, rating: season, count: fromEps?.count ?? 0, avg: fromEps?.avg ?? null });
  }
  arcs.sort((a, b) => b.rating - a.rating || (b.avg ?? -1) - (a.avg ?? -1) || b.count - a.count);
  const tiers = TIERS.map((t) => ({ ...t, arcs: [] as typeof arcs }));
  for (const a of arcs) tiers.find((t) => a.rating >= t.min)!.arcs.push(a);

  const halfMap = snap.h ?? {};
  // Detailed per-node breakdown (every episode, its watch state, date, runtime, your rating, IMDb & Trakt).
  const detailedArcs = guide.sagas.flatMap((s) =>
    s.nodes.map((n) => {
      const eps = n.groups.flatMap((g) =>
        g.episodes.map((ep) => {
          const done = watchedSet.has(ep.id);
          const halfSec = !done ? halfMap[ep.id] : undefined;
          const watchedSec = done && snap.w[ep.id] > 0 ? snap.w[ep.id] : undefined;
          const myRating = ratings[ep.id] ?? null;
          return {
            id: ep.id,
            title: ep.title,
            label: splitTitle(ep.title).label,
            fullTitle: ep.fullTitle,
            done,
            half: halfSec != null,
            watchedAt: watchedSec ? watchedSec * 1000 : halfSec ? halfSec * 1000 : null,
            runtime: ep.runtime ?? minutesOf({ ep, group: g, node: n, saga: s }),
            myRating,
            imdb: ep.rating,
            trakt: ep.traktRating ?? null,
            canon: ep.canon,
            nonCanon: !!ep.nonCanon,
            isAlt: !!(g.isAlternative || n.isAlternative),
          };
        }),
      );
      const nonAlt = eps.filter((e) => !e.isAlt);
      const doneCount = nonAlt.filter((e) => e.done).length;
      const ratedCount = eps.filter((e) => e.myRating != null).length;
      const minArcDone = nonAlt.filter((e) => e.done).reduce((m, e) => m + e.runtime, 0);
      const minArcTotal = nonAlt.reduce((m, e) => m + e.runtime, 0);
      const timed = eps.map((e) => e.watchedAt).filter((t): t is number => t != null);
      const span = timed.length ? fmtDateRange(Math.min(...timed), Math.max(...timed)) : null;
      const sk = arcKey(n);
      const seasonRating = sk ? (ratings[sk] ?? null) : null;
      const nodeFlat = byArc.get(n.uid);
      const fromEps = nodeFlat ? (weighted(nodeFlat.main, own) ?? weighted(nodeFlat.all, own)) : null;
      return {
        uid: n.uid,
        sagaTitle: s.title,
        title: n.title,
        type: n.type,
        isAlt: !!n.isAlternative,
        done: doneCount,
        total: nonAlt.length,
        ratedCount,
        minDone: minArcDone,
        minTotal: minArcTotal,
        span,
        seasonRating,
        epAvg: fromEps?.avg ?? null,
        epAvgCount: fromEps?.count ?? 0,
        imdb: n.rating,
        trakt: n.traktRating ?? null,
        eps,
      };
    }),
  );

  const arcProgress = islands.map((n) => {
    const eps = n.groups.flatMap((g) => g.episodes).filter((e) => e.canon);
    const done = eps.filter((e) => watchedSet.has(e.id)).length;
    return { title: n.title.replace(/ Arc$/, ''), done, total: eps.length };
  });

  return {
    canonWatched,
    canonTotal,
    canonPct: canonMinTotal ? (canonMinDone / canonMinTotal) * 100 : 0,
    totalWatched,
    totalEntries,
    minDone,
    minTotal,
    savedSoFarMin,
    chaptersSeen: chaptersSeen.size,
    animeSeen: animeSeen.size,
    onePaceWatched,
    onePaceTotal,
    islandsConquered,
    islandsTotal: islands.length,
    sagasConquered,
    sagasTotal: guide.sagas.length,
    first: first === Infinity ? null : first,
    last: last || null,
    show,
    community,
    tiers: tiers.filter((t) => t.arcs.length),
    ratingCount: Object.keys(ratings).length,
    arcProgress: arcProgress.filter((a) => a.done > 0),
    detailedArcs: detailedArcs.filter((a) => a.done > 0 || a.ratedCount > 0 || a.seasonRating != null),
    allDetailedArcs: detailedArcs,
  };
}

/** Crisp plain-text summary for Discord, WhatsApp, Reddit, etc. */
export function buildTextSummary(name?: string, shareUrl?: string, opts: ShareOptions = DEFAULT_SHARE_OPTIONS): string {
  const s = stats();
  const r = myRatings();
  const date = fmtDate(Date.now());
  const heading = name?.trim() ? `${name.trim()}'s One Pace Progress (${date})` : `One Pace Progress (${date})`;
  const lines = [heading];
  if (opts.progress) {
    lines.push(
      `• Watched: ${fmtSpan(s.minWatched)} of ${fmtSpan(s.minTotal)} (${s.selPct.toFixed(1)}%) · ${s.selWatched}/${s.selTotal} entries`,
      `• Canon route: ${s.canonWatched}/${s.canonTotal} (${s.canonPct.toFixed(1)}%) · Islands: ${s.islandsConquered}/${s.islandsTotal} · Sagas: ${s.sagasConquered}/${s.sagasTotal}`,
      `• One Pace episodes: ${s.onePaceWatched}/${s.onePaceTotal} · Saved vs anime: ${fmtHours(s.savedSoFarMin)}`,
    );
  }
  if (opts.ratings) {
    if (r.show) {
      const cmp = r.community ? ` (Trakt avg ${r.community.avg.toFixed(1)})` : '';
      lines.push(`• Show rating: ${r.show.avg.toFixed(1)}/10 from ${r.show.count} ratings${cmp}`);
    }
    if (r.tiers.length) {
      lines.push('• Arc tier list:');
      for (const t of r.tiers) {
        const items = t.arcs
          .map((a) => `${a.node.title.replace(/ Arc$/, '')} ${a.rating.toFixed(1)}${a.avg != null ? ` (avg ${a.avg.toFixed(2)})` : ''}`)
          .join(', ');
        lines.push(`  ${t.label} (${t.min ? `${t.min}+` : '<6'}): ${items}`);
      }
    }
  }
  if (shareUrl) lines.push('', shareUrl);
  return lines.join('\n');
}

/** Count currently watched entries & ratings for the share dialog hint. */
export function localShareCounts() {
  let watched = 0;
  for (const id of Object.keys(progress.watched)) if (isWatched(id)) watched++;
  return { watched, ratings: Object.keys(trakt.myRatings).length };
}
