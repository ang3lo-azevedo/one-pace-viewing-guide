import { For, Show, createSignal } from 'solid-js';
import { myRatings } from '../lib/myRatings';
import { fmtHours } from '../lib/stats';
import { isConnected, trakt } from '../store/trakt';
import { RATING_WORDS } from './EpisodeRow';
import { revealEpisode } from '../lib/focus';
import { flatEpisodes } from '../lib/guide';

const word = (r: number) => RATING_WORDS[Math.min(10, Math.max(1, Math.round(r)))];

/** Your rating of the whole show (from your Trakt ratings) and a tier list of the arcs you rated. */
export default function MyRatings() {
  const [open, setOpen] = createSignal(sessionStorage.getItem('op-myratings-open') === '1');
  const toggle = () => {
    setOpen(!open());
    sessionStorage.setItem('op-myratings-open', open() ? '1' : '0');
  };
  const r = myRatings;
  const goTo = (uid: string) => {
    const first = flatEpisodes.find((f) => f.node.uid === uid && !f.group.isAlternative);
    if (first) revealEpisode(first.ep.id);
  };

  return (
    <Show when={isConnected() || Object.keys(trakt.myRatings).length > 0}>
      <div class="card overflow-hidden" data-open-key={open() ? 'my-ratings' : undefined} data-open-title="Your ratings">
        <button
          class="flex w-full items-center gap-2 px-4 py-3 text-left hover:bg-sea-100 dark:hover:bg-sea-800/40"
          data-toggle
          onClick={toggle}
          aria-expanded={open()}
        >
          <span class="text-xs transition-transform" classList={{ 'rotate-90': open() }} aria-hidden="true">
            ▶
          </span>
          <span class="shrink-0 whitespace-nowrap font-display text-sm font-extrabold uppercase tracking-wide text-accent-600 dark:text-accent-400">
            Your ratings
          </span>
          <Show when={r().show}>
            {(s) => (
              <span class="ml-auto shrink-0 rounded-md bg-[#ed1c24] px-1.5 py-[3px] text-[11px] font-bold leading-none text-white" title="Your rating of the show so far">
                ★ {s().avg.toFixed(1)}
              </span>
            )}
          </Show>
        </button>

        <Show when={open()}>
          <div class="space-y-4 border-t border-sea-200 px-4 py-4 dark:border-sea-800">
            <Show
              when={r().show}
              fallback={
                <p class="text-sm text-sea-500 dark:text-sea-400">
                  Rate episodes or arcs on Trakt (the red Trakt buttons) and your rating of the show and a tier list of your favourite arcs show up here.
                </p>
              }
            >
              {(s) => (
                <div class="flex flex-wrap items-end gap-x-6 gap-y-2">
                  <div>
                    <div class="text-[11px] font-bold uppercase tracking-widest text-sea-500 dark:text-sea-400">Your show rating</div>
                    <div class="flex items-baseline gap-2">
                      <span class="font-display text-4xl font-black text-[#ed1c24]">{s().avg.toFixed(1)}</span>
                      <span class="text-sm text-sea-500 dark:text-sea-400">/ 10 · {word(s().avg)}</span>
                    </div>
                  </div>
                  <div class="text-xs leading-relaxed text-sea-500 dark:text-sea-400">
                    From your {s().count} {s().count === 1 ? 'rating' : 'ratings'} on Trakt ({fmtHours(s().min)} of watching), weighted by length.
                    <Show when={r().community}>
                      {(c) => (
                        <>
                          <br />
                          Trakt users give the same episodes {c().avg.toFixed(1)}
                          {Math.abs(s().avg - c().avg) >= 0.05 ? `, so you rate them ${Math.abs(s().avg - c().avg).toFixed(1)} ${s().avg > c().avg ? 'higher' : 'lower'}` : ', the same as you'}.
                        </>
                      )}
                    </Show>
                  </div>
                </div>
              )}
            </Show>

            <Show when={r().tiers.length}>
              <div>
                <div class="mb-2 text-[11px] font-bold uppercase tracking-widest text-sea-500 dark:text-sea-400">Your arc tier list</div>
                <div class="overflow-hidden rounded-lg border border-sea-200 dark:border-sea-800">
                  <For each={r().tiers}>
                    {(t) => (
                      <div class="flex border-b border-sea-200 last:border-b-0 dark:border-sea-800">
                        <div
                          class="flex w-12 shrink-0 flex-col items-center justify-center py-2 font-display text-xl font-black text-sea-900"
                          style={{ background: t.color }}
                          title={t.min ? `${t.min} and up` : 'Below 6'}
                        >
                          {t.label}
                          <span class="text-[9px] font-bold opacity-70">{t.min ? `${t.min}+` : '<6'}</span>
                        </div>
                        <div class="flex min-w-0 flex-1 flex-wrap gap-1.5 bg-sea-50 p-2 dark:bg-sea-950/40">
                          <For each={t.arcs}>
                            {(a) => (
                              <button
                                class="inline-flex items-center gap-1.5 rounded-md border border-sea-200 bg-white px-2 py-1 text-xs font-semibold text-sea-700 hover:border-accent-400 dark:border-sea-700 dark:bg-sea-900 dark:text-sea-200"
                                title={`You rated ${a.node.title} ${a.rating} on Trakt (${word(a.rating)})${a.avg != null ? ` · episode avg ${a.avg.toFixed(2)}` : ''}. Click to go to the arc.`}
                                onClick={() => goTo(a.node.uid)}
                              >
                                {a.node.title.replace(/ Arc$/, '')}
                                <span class="tabular-nums text-[#ed1c24]">{a.rating.toFixed(1)}</span>
                                <Show when={a.avg != null}>
                                  <span class="tabular-nums text-[11px] font-normal text-sea-500 dark:text-sea-400">
                                    · avg {a.avg!.toFixed(2)}
                                  </span>
                                </Show>
                              </button>
                            )}
                          </For>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
                <p class="mt-2 text-[11px] text-sea-500 dark:text-sea-400">
                  Only arcs you rated on Trakt are listed. Ties are ordered by your average episode rating.
                </p>
              </div>
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  );
}
