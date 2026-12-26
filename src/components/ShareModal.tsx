import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import {
  buildShareUrl,
  buildSnapshot,
  buildTextSummary,
  clearShareHash,
  computeSnapshotStats,
  localShareCounts,
  readShareFromHash,
  snapshotToExportJSON,
  type SharedSnapshot,
} from '../lib/share';
import { fmtDate, fmtHours, fmtSpan } from '../lib/stats';
import { trakt } from '../store/trakt';
import { RATING_WORDS } from './EpisodeRow';

const word = (r: number) => RATING_WORDS[Math.min(10, Math.max(1, Math.round(r)))];

function downloadJSON(filename: string, text: string) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Header "Share" button that opens the share link / summary / backup modal. */
export function ShareButton() {
  const [open, setOpen] = createSignal(false);
  const [name, setName] = createSignal(trakt.name || trakt.username || '');
  const [url, setUrl] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);
  const [copied, setCopied] = createSignal<'link' | 'text' | null>(null);
  const [showText, setShowText] = createSignal(false);

  const counts = () => localShareCounts();
  const summary = () => buildTextSummary(name(), url() || undefined);

  const refreshUrl = async () => {
    setError(null);
    try {
      setUrl(await buildShareUrl(name()));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  createEffect(() => {
    if (!open()) return;
    // Re-encode whenever name changes while open.
    name();
    void refreshUrl();
  });

  const copy = async (kind: 'link' | 'text', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      setError('Could not copy automatically — select the text and copy manually.');
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open()) setOpen(false);
  };
  onMount(() => window.addEventListener('keydown', onKey));
  onCleanup(() => window.removeEventListener('keydown', onKey));

  return (
    <>
      <button
        class="chip shrink-0 border-sea-600 font-semibold text-sea-200 hover:border-accent-400 hover:text-accent-400"
        onClick={() => {
          if (!name() && (trakt.name || trakt.username)) setName(trakt.name || trakt.username || '');
          setOpen(true);
        }}
        title="Share your progress, ratings and tier list"
      >
        ↗ <span class="hidden sm:inline">Share</span>
      </button>

      <Show when={open()}>
        <div
          class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-[2px]"
          onClick={(e) => e.target === e.currentTarget && setOpen(false)}
        >
          <div
            class="card max-h-[90vh] w-full max-w-lg overflow-y-auto p-4 shadow-2xl sm:p-5"
            role="dialog"
            aria-modal="true"
            aria-label="Share your progress"
          >
            <div class="mb-3 flex items-center justify-between gap-2">
              <h2 class="font-display text-lg font-black uppercase tracking-wide text-accent-600 dark:text-accent-400">
                Share your progress
              </h2>
              <button
                class="rounded-md px-2 py-1 text-sm text-sea-400 hover:bg-sea-200 hover:text-sea-700 dark:hover:bg-sea-800 dark:hover:text-sea-100"
                onClick={() => setOpen(false)}
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <p class="mb-3 text-xs leading-relaxed text-sea-500 dark:text-sea-400">
              Creates a read-only link containing your <b>{counts().watched}</b> watched entries, <b>{counts().ratings}</b> ratings,
              and preferences — compressed right into the URL (no server or account needed). Opening it never overwrites the other person's progress.
            </p>

            <label class="mb-3 block">
              <span class="mb-1 block text-[11px] font-bold uppercase tracking-widest text-sea-500 dark:text-sea-400">
                Display name (optional)
              </span>
              <input
                type="text"
                maxlength={40}
                placeholder="e.g. Angelo"
                value={name()}
                onInput={(e) => setName(e.currentTarget.value)}
                class="w-full rounded-lg border border-sea-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-accent-500 dark:border-sea-700 dark:bg-sea-950"
              />
            </label>

            <Show when={error()}>
              {(msg) => <p class="mb-3 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-500">{msg()}</p>}
            </Show>

            <div class="mb-3 space-y-2">
              <div class="flex gap-2">
                <input
                  type="text"
                  readonly
                  value={url() || 'Generating link…'}
                  onClick={(e) => e.currentTarget.select()}
                  class="min-w-0 flex-1 rounded-lg border border-sea-300 bg-sea-100 px-2.5 py-1.5 font-mono text-[11px] text-sea-700 outline-none dark:border-sea-700 dark:bg-sea-950 dark:text-sea-200"
                  aria-label="Shareable link"
                />
                <button
                  class="btn-watch shrink-0 px-3 py-1.5 text-xs"
                  disabled={!url()}
                  onClick={() => copy('link', url())}
                >
                  {copied() === 'link' ? '✓ Copied' : 'Copy link'}
                </button>
              </div>
              <Show when={url()}>
                <div class="text-[10px] text-sea-400">
                  Link length: {url().length.toLocaleString()} characters
                </div>
              </Show>
            </div>

            <div class="flex flex-wrap gap-2 border-t border-sea-200 pt-3 dark:border-sea-800">
              <button
                class="chip border-sea-300 px-3 py-1.5 text-xs font-semibold text-sea-700 hover:border-accent-400 hover:text-accent-500 dark:border-sea-600 dark:text-sea-200"
                onClick={() => copy('text', summary())}
              >
                {copied() === 'text' ? '✓ Summary copied' : 'Copy text summary'}
              </button>
              <button
                class="chip border-sea-300 px-3 py-1.5 text-xs font-semibold text-sea-700 hover:border-accent-400 hover:text-accent-500 dark:border-sea-600 dark:text-sea-200"
                onClick={() => setShowText(!showText())}
              >
                {showText() ? 'Hide preview' : 'Preview summary'}
              </button>
              <button
                class="chip ml-auto border-sea-300 px-3 py-1.5 text-xs font-semibold text-sea-700 hover:border-accent-400 hover:text-accent-500 dark:border-sea-600 dark:text-sea-200"
                onClick={() =>
                  downloadJSON(
                    `one-pace-full-backup-${new Date().toISOString().slice(0, 10)}.json`,
                    snapshotToExportJSON(buildSnapshot(name())),
                  )
                }
              >
                ⭳ Full backup (.json)
              </button>
            </div>

            <Show when={showText()}>
              <pre class="mt-3 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg border border-sea-200 bg-sea-100 p-2.5 text-[11px] leading-relaxed text-sea-700 dark:border-sea-800 dark:bg-sea-950 dark:text-sea-200">
                {summary()}
              </pre>
            </Show>
          </div>
        </div>
      </Show>
    </>
  );
}

/** Read-only banner/panel shown when opening a `#share=...` link. Never alters local data. */
export function SharedSnapshotView() {
  const [snap, setSnap] = createSignal<SharedSnapshot | null>(null);
  const load = () => void readShareFromHash().then((s) => setSnap(s));

  onMount(() => {
    load();
    window.addEventListener('hashchange', load);
  });
  onCleanup(() => window.removeEventListener('hashchange', load));

  const data = createMemo(() => (snap() ? computeSnapshotStats(snap()!) : null));
  const close = () => {
    clearShareHash();
    setSnap(null);
  };

  return (
    <Show when={snap() && data()}>
      {(d) => (
        <section class="card space-y-4 border-2 border-accent-500/60 p-4 sm:p-5">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div class="text-[11px] font-bold uppercase tracking-widest text-accent-600 dark:text-accent-400">
                Shared progress · read-only
              </div>
              <h2 class="font-display text-xl font-black">
                {snap()!.n ? `${snap()!.n}'s One Pace Voyage` : 'Shared One Pace Voyage'}
              </h2>
              <div class="text-xs text-sea-500 dark:text-sea-400">
                Snapshot from {fmtDate(snap()!.at * 1000)}
                {d().first != null ? ` · Started ${fmtDate(d().first!)}` : ''}
                {d().last != null ? ` · Last watched ${fmtDate(d().last!)}` : ''}
                {' · '}Your own progress is untouched.
              </div>
            </div>
            <div class="flex flex-wrap gap-1.5">
              <button
                class="chip border-sea-300 text-xs font-semibold text-sea-700 hover:border-accent-400 hover:text-accent-500 dark:border-sea-600 dark:text-sea-200"
                onClick={() =>
                  downloadJSON(
                    `one-pace-shared-${(snap()!.n || 'voyage').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`,
                    snapshotToExportJSON(snap()!),
                  )
                }
              >
                ⭳ Download .json
              </button>
              <button
                class="chip border-accent-500 bg-accent-500 text-xs font-semibold text-white hover:opacity-90"
                onClick={close}
              >
                Close
              </button>
            </div>
          </div>

          <div>
            <div class="mb-1 flex items-end justify-between gap-3">
              <div>
                <div class="text-xs font-bold uppercase tracking-widest text-accent-600 dark:text-accent-400">Canon route</div>
                <div class="text-sm text-sea-500 dark:text-sea-400">
                  {d().canonWatched} of {d().canonTotal} episodes watched · % by watch time
                </div>
              </div>
              <div class="font-display text-3xl font-black tabular-nums text-accent-600 dark:text-accent-400">
                {d().canonPct.toFixed(1)}%
              </div>
            </div>
            <div class="h-3 overflow-hidden rounded-full bg-sea-200 dark:bg-sea-800">
              <div class="voyage-fill h-full rounded-full" style={{ width: `${Math.max(d().canonPct, 1.5)}%` }} />
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div class="rounded-lg bg-sea-100 px-3 py-2 dark:bg-sea-950/60">
              <div class="font-display text-lg font-black tabular-nums text-accent-600 dark:text-accent-300">{fmtSpan(d().minDone)}</div>
              <div class="text-[10px] font-semibold uppercase tracking-wide text-sea-500 dark:text-sea-400">Watched</div>
            </div>
            <div class="rounded-lg bg-sea-100 px-3 py-2 dark:bg-sea-950/60">
              <div class="font-display text-lg font-black tabular-nums text-accent-600 dark:text-accent-300">
                {d().totalWatched}/{d().totalEntries}
              </div>
              <div class="text-[10px] font-semibold uppercase tracking-wide text-sea-500 dark:text-sea-400">Entries</div>
            </div>
            <div class="rounded-lg bg-sea-100 px-3 py-2 dark:bg-sea-950/60">
              <div class="font-display text-lg font-black tabular-nums text-accent-600 dark:text-accent-300">
                {d().islandsConquered}/{d().islandsTotal}
              </div>
              <div class="text-[10px] font-semibold uppercase tracking-wide text-sea-500 dark:text-sea-400">Islands</div>
            </div>
            <div class="rounded-lg bg-sea-100 px-3 py-2 dark:bg-sea-950/60">
              <div class="font-display text-lg font-black tabular-nums text-accent-600 dark:text-accent-300">
                {d().sagasConquered}/{d().sagasTotal}
              </div>
              <div class="text-[10px] font-semibold uppercase tracking-wide text-sea-500 dark:text-sea-400">Sagas</div>
            </div>
          </div>

          <Show when={d().show}>
            {(s) => (
              <div class="flex flex-wrap items-end gap-x-6 gap-y-2 border-t border-sea-200 pt-3 dark:border-sea-800">
                <div>
                  <div class="text-[11px] font-bold uppercase tracking-widest text-sea-500 dark:text-sea-400">Show rating</div>
                  <div class="flex items-baseline gap-2">
                    <span class="font-display text-3xl font-black text-[#ed1c24]">{s().avg.toFixed(1)}</span>
                    <span class="text-sm text-sea-500 dark:text-sea-400">/ 10 · {word(s().avg)}</span>
                  </div>
                </div>
                <div class="text-xs leading-relaxed text-sea-500 dark:text-sea-400">
                  From {s().count} ratings ({fmtHours(s().min)} of watching), weighted by length.
                  <Show when={d().community}>
                    {(c) => (
                      <>
                        <br />
                        Trakt users give the same episodes {c().avg.toFixed(1)}.
                      </>
                    )}
                  </Show>
                </div>
              </div>
            )}
          </Show>

          <Show when={d().tiers.length}>
            <div>
              <div class="mb-2 text-[11px] font-bold uppercase tracking-widest text-sea-500 dark:text-sea-400">Arc tier list</div>
              <div class="overflow-hidden rounded-lg border border-sea-200 dark:border-sea-800">
                <For each={d().tiers}>
                  {(t) => (
                    <div class="flex border-b border-sea-200 last:border-b-0 dark:border-sea-800">
                      <div
                        class="flex w-12 shrink-0 flex-col items-center justify-center py-2 font-display text-xl font-black text-sea-900"
                        style={{ background: t.color }}
                      >
                        {t.label}
                        <span class="text-[9px] font-bold opacity-70">{t.min ? `${t.min}+` : '<6'}</span>
                      </div>
                      <div class="flex min-w-0 flex-1 flex-wrap gap-1.5 bg-sea-50 p-2 dark:bg-sea-950/40">
                        <For each={t.arcs}>
                          {(a) => (
                            <span
                              class="inline-flex items-center gap-1.5 rounded-md border border-sea-200 bg-white px-2 py-1 text-xs font-semibold text-sea-700 dark:border-sea-700 dark:bg-sea-900 dark:text-sea-200"
                              title={`Rated ${a.node.title} ${a.rating} (${word(a.rating)})${a.avg != null ? ` · episode avg ${a.avg.toFixed(2)}` : ''}`}
                            >
                              {a.node.title.replace(/ Arc$/, '')}
                              <span class="tabular-nums text-[#ed1c24]">{a.rating.toFixed(1)}</span>
                            </span>
                          )}
                        </For>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <Show when={d().arcProgress.length}>
            <div class="border-t border-sea-200 pt-3 dark:border-sea-800">
              <div class="mb-2 text-[11px] font-bold uppercase tracking-widest text-sea-500 dark:text-sea-400">
                Arcs started ({d().arcProgress.length})
              </div>
              <div class="flex flex-wrap gap-1.5">
                <For each={d().arcProgress}>
                  {(a) => (
                    <span
                      class="rounded-md border px-2 py-0.5 text-xs font-semibold tabular-nums"
                      classList={{
                        'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300': a.done === a.total,
                        'border-sea-200 bg-sea-100 text-sea-700 dark:border-sea-700 dark:bg-sea-900 dark:text-sea-200': a.done < a.total,
                      }}
                    >
                      {a.done === a.total ? '✓ ' : ''}
                      {a.title} {a.done}/{a.total}
                    </span>
                  )}
                </For>
              </div>
            </div>
          </Show>
        </section>
      )}
    </Show>
  );
}
