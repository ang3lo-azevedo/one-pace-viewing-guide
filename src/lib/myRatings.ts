import { createMemo } from 'solid-js';
import { extraCategory, flatById, flatEpisodes, type FlatEpisode } from './guide';
import { minutesOf } from './stats';
import { trakt, LOG_ARC_KEYS, isLogArc } from '../store/trakt';
import type { GuideNode } from '../types';

export interface ArcScore {
  node: GuideNode;
  /** Your rating of the arc (the one you gave its season on Trakt). */
  rating: number;
  /** True when you rated the arc itself on Trakt. */
  direct: boolean;
  /** Episodes of the arc you rated. */
  count: number;
  /** Runtime-weighted average of your rated episodes in this arc (used to break ties). */
  avg: number | null;
}

export interface Tier {
  label: string;
  min: number;
  color: string;
  arcs: ArcScore[];
}

const TIERS: Omit<Tier, 'arcs'>[] = [
  { label: 'S', min: 9, color: '#ff7f7f' },
  { label: 'A', min: 8, color: '#ffbf7f' },
  { label: 'B', min: 7, color: '#ffdf7f' },
  { label: 'C', min: 6, color: '#d8f07a' },
  { label: 'D', min: 0, color: '#9fd8a8' },
];

/** Average weighted by runtime, so a long episode counts more than a short one. */
function weighted(list: FlatEpisode[], rating: (f: FlatEpisode) => number | undefined) {
  let sum = 0;
  let min = 0;
  let count = 0;
  for (const f of list) {
    const r = rating(f);
    if (!r) continue;
    const m = minutesOf(f);
    sum += r * m;
    min += m;
    count++;
  }
  return min ? { avg: sum / min, min, count } : null;
}

/**
 * Runtime-weighted average of your Trakt ratings over a list of episode ids.
 * When `mainOnly` is true (used for arcs), prefers main-route episodes so it matches the tier list.
 */
export function weightedEpisodeAvg(ids: string[], mainOnly = false) {
  const mine = trakt.myRatings;
  const all = ids.map((id) => flatById.get(id)).filter((f): f is FlatEpisode => !!f);
  if (mainOnly) {
    const main = all.filter((f) => extraCategory(f.group, f.node) == null);
    const hit = weighted(main, (f) => mine[f.ep.id]);
    if (hit) return hit;
  }
  return weighted(all, (f) => mine[f.ep.id]);
}

export const myRatings = createMemo(() => {
  const mine = trakt.myRatings;
  const own = (f: FlatEpisode) => mine[f.ep.id];
  // A film listed twice (main and alternative placement) shares one rating: count it once.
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
  // The community rating of the same episodes, to compare with.
  const community = weighted(unique.filter((f) => own(f)), (f) => f.ep.traktRating ?? undefined);

  const byArc = new Map<string, { node: GuideNode; main: FlatEpisode[]; all: FlatEpisode[] }>();
  for (const f of flatEpisodes) {
    if (f.node.type !== 'arc' || f.node.isAlternative) continue;
    const a = byArc.get(f.node.uid) ?? { node: f.node, main: [], all: [] };
    a.all.push(f);
    if (extraCategory(f.group, f.node) == null) a.main.push(f);
    byArc.set(f.node.uid, a);
  }
  const arcs: ArcScore[] = [];
  for (const { node, main, all } of byArc.values()) {
    const key = isLogArc(node.id)
      ? LOG_ARC_KEYS[node.id]
      : node.traktSeason?.trakt
        ? `season:${node.traktSeason.trakt}`
        : null;
    const season = key ? mine[key] : undefined;
    if (!season) continue;
    const fromEps = weighted(main, own) ?? weighted(all, own);
    arcs.push({ node, rating: season, direct: true, count: fromEps?.count ?? 0, avg: fromEps?.avg ?? null });
  }
  arcs.sort((a, b) => b.rating - a.rating || (b.avg ?? -1) - (a.avg ?? -1) || b.count - a.count);
  const tiers: Tier[] = TIERS.map((t) => ({ ...t, arcs: [] }));
  for (const a of arcs) tiers.find((t) => a.rating >= t.min)!.arcs.push(a);

  return { show, community, arcs, tiers: tiers.filter((t) => t.arcs.length) };
});
