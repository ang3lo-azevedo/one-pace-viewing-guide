import { firstPartDone, waitingOn } from './pause';
import { createMemo, createRoot, createSignal } from 'solid-js';
import { visibleSagas } from './filter';
import { isWatched } from '../store/progress';
import { prefs } from '../store/prefs';
import { isDone } from './alternatives';
import { orderKey } from './layout';
import type { Episode } from '../types';

/**
 * Revealing an episode: open its saga, arc and section(s), then scroll to it and flash it.
 * Used on page load (your furthest-watched episode) and by "Continue watching".
 */
export interface FocusTarget {
  epId: string;
  sagaId: string;
  nodeUid: string;
  /** The section holding the episode plus any section it is nested in. */
  groupUids: Set<string>;
}

interface Row {
  ep: Episode;
  kind: string;
  nodeTitle: string;
  sagaId: string;
  nodeUid: string;
  groupUid: string;
  anchorOf?: string;
  alt: boolean;
}

/** Every listed episode in watch order (respects the current filters). */
function rows(): Row[] {
  const out: Row[] = [];
  for (const s of visibleSagas())
    for (const n of s.nodes)
      for (const g of n.groups)
        for (const e of g.episodes)
          out.push({ ep: e, kind: g.kind, nodeTitle: n.title, sagaId: s.id, nodeUid: n.uid, groupUid: g.uid, anchorOf: g.afterEpisode, alt: g.isAlternative || n.isAlternative });
  // On-screen order (nested sections right after the episode they follow).
  const key = orderKey();
  return out.sort((a, b) => (key.get(a.ep.id) ?? 0) - (key.get(b.ep.id) ?? 0));
}

function targetFor(epId: string, list: Row[] = rows()): FocusTarget | null {
  const hit = list.find((r) => r.ep.id === epId);
  if (!hit) return null;
  const groupOfEp = new Map(list.map((r) => [r.ep.id, r.groupUid]));
  const groupUids = new Set<string>([hit.groupUid]);
  let anchor = hit.anchorOf;
  while (anchor && groupOfEp.has(anchor)) {
    const uid = groupOfEp.get(anchor)!;
    if (groupUids.has(uid)) break;
    groupUids.add(uid);
    anchor = list.find((r) => r.groupUid === uid)?.anchorOf;
  }
  return { epId: hit.ep.id, sagaId: hit.sagaId, nodeUid: hit.nodeUid, groupUids };
}

/**
 * Your furthest-watched episode. Alternative placements don't count: a film listed twice
 * (Strong World at Thriller Bark and after Post-War) is one film on Trakt, so a sync marks both,
 * and the later copy would put your place ahead of where you are.
 */
function lastWatchedIndex(list: Row[]): number {
  let idx = -1;
  for (let i = 0; i < list.length; i++) if (!list[i].alt && isWatched(list[i].ep.id)) idx = i;
  if (idx < 0) for (let i = 0; i < list.length; i++) if (isWatched(list[i].ep.id)) idx = i;
  return idx;
}

/** The next unwatched episode after your furthest-watched one (first episode if none). */
function nextRow(list: Row[]): Row | null {
  const start = lastWatchedIndex(list) + 1;
  const todo = (r: Row) => !r.alt && !isDone(r.ep.id);
  // Just finished a special watched mid-episode (Monsters inside Thriller Bark 13): go back
  // and finish that episode before moving on.
  const last = list[start - 1];
  if (last?.anchorOf) {
    const anchor = list.find((r) => r.ep.id === last.anchorOf);
    if (anchor && todo(anchor) && !waitingOn(anchor.ep.id).length) return anchor;
  }
  // First part of a paused episode watched: next is what you paused it for.
  const step = (r: Row) => {
    const w = firstPartDone(r.ep.id) ? waitingOn(r.ep.id)[0] : undefined;
    return (w && list.find((x) => x.ep.id === w.ep.id)) ?? r;
  };
  for (let i = start; i < list.length; i++) if (todo(list[i])) return step(list[i]);
  for (let i = 0; i < start; i++) if (todo(list[i])) return step(list[i]);
  return null;
}

/** Your place: the next episode to watch, or the last watched one when everything is done. */
function placeTarget(list: Row[] = rows()): FocusTarget | null {
  const i = lastWatchedIndex(list);
  if (i < 0) return null;
  return targetFor((nextRow(list) ?? list[i]).ep.id, list);
}

// Your place opens on load either way; only "Jump to my last episode" also scrolls to it.
const initial = placeTarget();

/** The saga you are in (even when the page opens at the top), or null without progress. */
export const homeSagaId: string | null = initial?.sagaId ?? null;

/** The episode opened on page load (your next one), or null without progress. */
export const focusTarget: FocusTarget | null = initial;

const [revealSignal, setReveal] = createSignal<FocusTarget | null>(initial);
/** Sagas, arcs and sections open themselves when this points inside them. */
export const reveal = revealSignal;

function scrollTo(epId: string) {
  const el = document.querySelector<HTMLElement>(`[data-ep="${CSS.escape(epId)}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('focus-flash');
  void el.offsetWidth; // restart the animation
  el.classList.add('focus-flash');
  setTimeout(() => el.classList.remove('focus-flash'), 2500);
}

/** Open everything around an episode and scroll to it. */
export function revealEpisode(epId: string) {
  const t = targetFor(epId);
  if (!t) return;
  setReveal(t);
  setTimeout(() => scrollTo(epId), 80);
}

// Until you scroll, tap or type, the page may still move to your place (progress that arrives
// from Trakt a moment after load, e.g. on a new device).
let touched = false;
if (typeof window !== 'undefined')
  for (const ev of ['wheel', 'touchstart', 'keydown', 'pointerdown'])
    window.addEventListener(ev, () => (touched = true), { once: true, passive: true });

/**
 * After a Trakt sync: if the page opened without any progress (so at the top, with the first
 * saga open) and you have not touched it yet, open and scroll to your last watched episode.
 */
export function focusAfterSync() {
  if (focusTarget || touched) return;
  const t = placeTarget();
  if (!t) return;
  setReveal(t);
  if (prefs.openAt === 'last') setTimeout(() => scrollTo(t.epId), 120);
}

/** Scroll to the page-load target (call once after the first render). */
export function scrollToFocus() {
  if (focusTarget) scrollTo(focusTarget.epId);
}

/** The next unwatched episode after your furthest-watched one (first episode if none). */
export const nextUp = createRoot(() => createMemo<Row | null>(() => nextRow(rows())));
