import { flatById, flatEpisodes, splitTitle, type FlatEpisode } from './guide';
import { episodeIncluded } from './filter';
import { isWatched, progress } from '../store/progress';

/**
 * Episodes you pause mid-way to watch something else, then finish (Thriller Bark 13: pause at
 * 06:40 for the Monsters special). They are marked by a "Pause at ..." note and have sections
 * shown right after them. They are checked in two parts: up to the pause, which unlocks what
 * you pause for, and the rest, which unlocks once that is watched.
 */
const PAUSE = /^Pause at/i;
const inlineAfter = new Map<string, FlatEpisode[]>();
for (const f of flatEpisodes) {
  if (!f.ep.notes?.some((n) => PAUSE.test(n))) continue;
  const after = flatEpisodes.filter((x) => x.node === f.node && x.group.afterEpisode === f.ep.id);
  if (after.length) inlineAfter.set(f.ep.id, after);
}

/** What you still need to watch before finishing this episode (empty for most episodes). */
export function waitingOn(epId: string): FlatEpisode[] {
  const after = inlineAfter.get(epId);
  if (!after) return [];
  return after.filter((f) => episodeIncluded(f.ep, f.group, f.node) && !isWatched(f.ep.id));
}

const included = (epId: string) => (inlineAfter.get(epId) ?? []).filter((f) => episodeIncluded(f.ep, f.group, f.node));

/** Whether you pause this episode: false when what you would pause it for is left out. */
export const hasPause = (epId: string) => included(epId).length > 0;

/** The first part (up to the pause) is watched: checked, or clear from what you watched after it. */
export const firstPartDone = (epId: string) =>
  progress.half[epId] != null || firstPartFixed(epId);

/** Something after the first part is watched, so the first part can't be unchecked on its own. */
export const firstPartFixed = (epId: string): boolean => isWatched(epId) || included(epId).some((f) => isWatched(f.ep.id));

/** When you pause it ("22:33"). */
export const pauseTime = (epId: string) => flatById.get(epId)?.ep.notes?.find((n) => PAUSE.test(n))?.match(/\d+:\d+/)?.[0] ?? 'the pause';

/** Whole minutes watched up to the pause (e.g. "19:53" -> 19), or 0 if no timestamp is listed. */
export function pauseMinutes(epId: string): number {
  const m = pauseTime(epId).match(/^(\d+):(\d+)$/);
  return m ? +m[1] : 0;
}

const anchorOf = new Map([...inlineAfter].flatMap(([id, after]) => after.map((f) => [f.ep.id, id] as const)));

/** The paused episode this one is watched inside of, if any. */
export const insideOf = (epId: string): FlatEpisode | null => flatById.get(anchorOf.get(epId) ?? '') ?? null;

/** The episode whose first part you have to watch before this one, or null when it is unlocked. */
export function lockedBy(epId: string): FlatEpisode | null {
  const anchor = insideOf(epId);
  return anchor && !isWatched(epId) && !firstPartDone(anchor.ep.id) ? anchor : null;
}

/** The "Pause at ..." note of an episode, if it has one. */
export function pauseNote(f: FlatEpisode): string | null {
  return inlineAfter.has(f.ep.id) ? (f.ep.notes?.find((n) => PAUSE.test(n)) ?? null) : null;
}

/** Short name for a waiting entry ("Monsters: 103 Mercies..." -> its label). */
export const shortName = (f: FlatEpisode) => splitTitle(f.ep.title).label.split(":")[0].trim();
