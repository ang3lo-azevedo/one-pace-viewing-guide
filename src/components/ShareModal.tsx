import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import {
  buildShareUrl,
  buildSnapshot,
  buildTextSummary,
  clearShareHash,
  computeSnapshotStats,
  DEFAULT_SHARE_OPTIONS,
  localShareCounts,
  readShareFromHash,
  snapshotToExportJSON,
  type SharedSnapshot,
  type ShareOptions,
} from '../lib/share';
import {
  connectGist,
  disconnectGist,
  fetchGistSnapshot,
  gistPageUrl,
  gistShareUrl,
  gistState,
  readGistIdFromHash,
  syncGistNow,
  updateGistPrefs,
} from '../lib/gistSync';
import { fmtDate, fmtDateTime, fmtDuration, fmtHours, fmtSpan } from '../lib/stats';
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

/** Header "Share" button that opens the Live link (Gist) / Snapshot / Backup modal. */
export function ShareButton() {
  const [open, setOpen] = createSignal(false);
  const [tab, setTab] = createSignal<'live' | 'snapshot'>('live');
  const [name, setName] = createSignal(gistState().name || trakt.name || trakt.username || '');
  const [token, setToken] = createSignal('');
  const [existingId, setExistingId] = createSignal('');
  const [snapUrl, setSnapUrl] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);
  const [copied, setCopied] = createSignal<'link' | 'text' | null>(null);
  const [showText, setShowText] = createSignal(false);
  const [showJson, setShowJson] = createSignal(false);
  const [shareOpts, setShareOpts] = createSignal<ShareOptions>({ ...gistState().shareOptions });

  const counts = () => localShareCounts();
  const isLive = () => !!gistState().token && !!gistState().gistId;
  const activeUrl = () => (tab() === 'live' && isLive() ? gistShareUrl() : snapUrl());
  const summary = () => buildTextSummary(name(), activeUrl() || undefined, shareOpts());
  const nothingSelected = () => !shareOpts().progress && !shareOpts().ratings && !shareOpts().prefs;
  const payloadJson = createMemo(() => (showJson() ? JSON.stringify(buildSnapshot(name(), shareOpts()), null, 2) : ''));

  const setOpt = (key: keyof ShareOptions, value: boolean) => {
    const next: ShareOptions = { ...shareOpts(), [key]: value };
    setShareOpts(next);
    updateGistPrefs({ shareOptions: next });
  };

  const refreshSnapUrl = async () => {
    if (nothingSelected()) {
      setSnapUrl('');
      return;
    }
    setError(null);
    try {
      setSnapUrl(await buildShareUrl(name(), shareOpts()));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  createEffect(() => {
    if (!open() || tab() !== 'snapshot') return;
    name();
    shareOpts();
    void refreshSnapUrl();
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

  const handleConnect = async () => {
    setError(null);
    try {
      await connectGist(token(), name(), existingId(), shareOpts());
      setToken('');
      setExistingId('');
    } catch (e) {
      setError((e as Error).message);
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
          if (!name() && (gistState().name || trakt.name || trakt.username))
            setName(gistState().name || trakt.name || trakt.username || '');
          setError(null);
          setOpen(true);
        }}
        title="Share your progress, ratings and tier list"
      >
        ↗ <span class="hidden sm:inline">Share</span>
        <Show when={isLive()}>
          <span class="ml-0.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-400" title="Live Gist share active" />
        </Show>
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

            <div class="mb-3 flex gap-1 border-b border-sea-200 dark:border-sea-800" role="tablist">
              <button
                role="tab"
                aria-selected={tab() === 'live'}
                class="-mb-px border-b-2 px-3 py-1.5 text-xs font-semibold transition-colors"
                classList={{
                  'border-accent-500 text-accent-600 dark:text-accent-300': tab() === 'live',
                  'border-transparent text-sea-500 hover:text-sea-800 dark:text-sea-400 dark:hover:text-sea-100': tab() !== 'live',
                }}
                onClick={() => (setError(null), setTab('live'))}
              >
                Live link (synced)
              </button>
              <button
                role="tab"
                aria-selected={tab() === 'snapshot'}
                class="-mb-px border-b-2 px-3 py-1.5 text-xs font-semibold transition-colors"
                classList={{
                  'border-accent-500 text-accent-600 dark:text-accent-300': tab() === 'snapshot',
                  'border-transparent text-sea-500 hover:text-sea-800 dark:text-sea-400 dark:hover:text-sea-100': tab() !== 'snapshot',
                }}
                onClick={() => (setError(null), setTab('snapshot'))}
              >
                Snapshot link
              </button>
            </div>

            <label class="mb-3 block">
              <span class="mb-1 block text-[11px] font-bold uppercase tracking-widest text-sea-500 dark:text-sea-400">
                Display name (optional)
              </span>
              <input
                type="text"
                maxlength={40}
                placeholder="e.g. Angelo"
                value={name()}
                onInput={(e) => {
                  const v = e.currentTarget.value;
                  setName(v);
                  if (isLive()) updateGistPrefs({ name: v });
                }}
                class="w-full rounded-lg border border-sea-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-accent-500 dark:border-sea-700 dark:bg-sea-950"
              />
            </label>

            <div class="mb-3 rounded-lg border border-sea-200 bg-sea-100/70 p-2.5 dark:border-sea-800 dark:bg-sea-950/40">
              <div class="mb-1.5 flex items-center justify-between gap-2">
                <span class="text-[11px] font-bold uppercase tracking-widest text-sea-500 dark:text-sea-400">
                  What to share
                </span>
                <Show when={isLive()}>
                  <span class="text-[10px] text-sea-400">Applies to live Gist &amp; snapshot</span>
                </Show>
              </div>
              <div class="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs text-sea-700 dark:text-sea-200">
                <label class="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    class="h-4 w-4 accent-accent-500"
                    checked={shareOpts().progress}
                    onChange={(e) => setOpt('progress', e.currentTarget.checked)}
                  />
                  <span>
                    Progress <span class="text-[10px] text-sea-400">({counts().watched})</span>
                  </span>
                </label>
                <label
                  class="flex items-center gap-1.5"
                  classList={{
                    'cursor-pointer': shareOpts().progress,
                    'cursor-not-allowed opacity-50': !shareOpts().progress,
                  }}
                >
                  <input
                    type="checkbox"
                    class="h-4 w-4 accent-accent-500"
                    checked={shareOpts().progress && shareOpts().dates}
                    disabled={!shareOpts().progress}
                    onChange={(e) => setOpt('dates', e.currentTarget.checked)}
                  />
                  <span>Watch dates</span>
                </label>
                <label class="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    class="h-4 w-4 accent-accent-500"
                    checked={shareOpts().ratings}
                    onChange={(e) => setOpt('ratings', e.currentTarget.checked)}
                  />
                  <span>
                    Ratings <span class="text-[10px] text-sea-400">({counts().ratings})</span>
                  </span>
                </label>
                <label class="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    class="h-4 w-4 accent-accent-500"
                    checked={shareOpts().prefs}
                    onChange={(e) => setOpt('prefs', e.currentTarget.checked)}
                  />
                  <span>Preferences</span>
                </label>
              </div>
              <Show when={nothingSelected()}>
                <p class="mt-1.5 text-[11px] text-amber-600 dark:text-amber-400">Select at least one thing to share.</p>
              </Show>
            </div>

            <Show when={error() || gistState().lastError}>
              <p class="mb-3 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-500">{error() || gistState().lastError}</p>
            </Show>

            <Show when={tab() === 'live'}>
              <Show
                when={isLive()}
                fallback={
                  <div class="mb-3 space-y-2.5 text-xs text-sea-500 dark:text-sea-400">
                    <p class="leading-relaxed">
                      Creates a short, unlisted <b>GitHub Gist</b> link containing all <b>{counts().watched}</b> watched entries,{' '}
                      <b>{counts().ratings}</b> ratings, and preferences — and keeps it auto-synced as you watch.
                      It also doubles as a permanent cloud backup outside Trakt.
                    </p>
                    <p class="leading-relaxed">
                      Paste a GitHub token with only the <b>gist</b> scope (
                      <a
                        href="https://github.com/settings/tokens/new?scopes=gist&description=One+Pace+Viewing+Guide"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="font-semibold text-accent-500 hover:underline dark:text-accent-300"
                      >
                        create one here
                      </a>
                      ). It stays only in this browser and is never put in the link.
                    </p>
                    <input
                      type="password"
                      placeholder="ghp_... (gist permission only)"
                      value={token()}
                      onInput={(e) => setToken(e.currentTarget.value)}
                      class="w-full rounded-lg border border-sea-300 bg-white px-3 py-1.5 font-mono text-xs text-sea-800 outline-none focus:border-accent-500 dark:border-sea-700 dark:bg-sea-950 dark:text-sea-100"
                      aria-label="GitHub token"
                    />
                    <input
                      type="text"
                      placeholder="Existing Gist ID (optional — leave blank to create a new one)"
                      value={existingId()}
                      onInput={(e) => setExistingId(e.currentTarget.value)}
                      class="w-full rounded-lg border border-sea-300 bg-white px-3 py-1.5 font-mono text-xs text-sea-800 outline-none focus:border-accent-500 dark:border-sea-700 dark:bg-sea-950 dark:text-sea-100"
                      aria-label="Existing Gist ID"
                    />
                    <button
                      class="btn-watch w-full justify-center py-2 text-xs disabled:opacity-50"
                      disabled={gistState().syncing || !token().trim() || nothingSelected()}
                      onClick={() => void handleConnect()}
                    >
                      {gistState().syncing ? 'Connecting…' : existingId().trim() ? 'Connect Gist & sync now' : 'Create live link'}
                    </button>
                  </div>
                }
              >
                <div class="mb-3 space-y-2.5">
                  <div class="flex gap-2">
                    <input
                      type="text"
                      readonly
                      value={gistShareUrl()}
                      onClick={(e) => e.currentTarget.select()}
                      class="min-w-0 flex-1 rounded-lg border border-sea-300 bg-sea-100 px-2.5 py-1.5 font-mono text-[11px] text-sea-700 outline-none dark:border-sea-700 dark:bg-sea-950 dark:text-sea-200"
                      aria-label="Live shareable link"
                    />
                    <button
                      class="btn-watch shrink-0 px-3 py-1.5 text-xs"
                      onClick={() => copy('link', gistShareUrl())}
                    >
                      {copied() === 'link' ? '✓ Copied' : 'Copy link'}
                    </button>
                  </div>
                  <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-sea-500 dark:text-sea-400">
                    <span class="font-semibold text-emerald-600 dark:text-emerald-400">
                      {gistState().syncing ? 'Syncing…' : '● Live'}
                    </span>
                    <Show when={gistState().lastSyncedAt}>
                      <span>Last synced {fmtDateTime(gistState().lastSyncedAt!)}</span>
                    </Show>
                    <a
                      href={gistPageUrl()}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="font-semibold text-accent-500 hover:underline dark:text-accent-300"
                    >
                      ↗ View Gist on GitHub
                    </a>
                  </div>
                  <div class="rounded-lg border border-sea-200 bg-sea-100/60 px-2.5 py-1.5 font-mono text-[10px] text-sea-500 dark:border-sea-800 dark:bg-sea-950/40 dark:text-sea-400">
                    {gistPageUrl()} · one-pace-progress.json
                  </div>
                  <div class="flex flex-wrap items-center gap-2">
                    <label class="flex cursor-pointer items-center gap-1.5 text-xs text-sea-600 dark:text-sea-300">
                      <input
                        type="checkbox"
                        class="h-4 w-4 accent-accent-500"
                        checked={gistState().autoSync}
                        onChange={(e) => updateGistPrefs({ autoSync: e.currentTarget.checked })}
                      />
                      Auto-sync changes
                    </label>
                    <button
                      class="chip ml-auto border-sea-300 px-2.5 py-1 text-[11px] font-semibold text-sea-600 hover:border-accent-400 hover:text-accent-500 disabled:opacity-50 dark:border-sea-600 dark:text-sea-300"
                      disabled={gistState().syncing || nothingSelected()}
                      onClick={() => void syncGistNow(true)}
                    >
                      ↻ Sync now
                    </button>
                    <button
                      class="chip border-sea-300 px-2.5 py-1 text-[11px] font-semibold text-red-500 hover:border-red-400 dark:border-sea-600"
                      onClick={() => {
                        if (confirm('Disconnect live Gist syncing on this browser? Your Gist on GitHub will not be deleted.')) disconnectGist();
                      }}
                    >
                      Disconnect
                    </button>
                  </div>
                </div>
              </Show>
            </Show>

            <Show when={tab() === 'snapshot'}>
              <p class="mb-3 text-xs leading-relaxed text-sea-500 dark:text-sea-400">
                A static snapshot compressed right into the URL using the options selected above (no setup needed; does not auto-update).
              </p>
              <div class="mb-3 space-y-2">
                <div class="flex gap-2">
                  <input
                    type="text"
                    readonly
                    value={nothingSelected() ? '' : snapUrl() || 'Generating link…'}
                    placeholder="Select at least one item above"
                    onClick={(e) => e.currentTarget.select()}
                    class="min-w-0 flex-1 rounded-lg border border-sea-300 bg-sea-100 px-2.5 py-1.5 font-mono text-[11px] text-sea-700 outline-none dark:border-sea-700 dark:bg-sea-950 dark:text-sea-200"
                    aria-label="Snapshot link"
                  />
                  <button
                    class="btn-watch shrink-0 px-3 py-1.5 text-xs disabled:opacity-50"
                    disabled={!snapUrl() || nothingSelected()}
                    onClick={() => copy('link', snapUrl())}
                  >
                    {copied() === 'link' ? '✓ Copied' : 'Copy link'}
                  </button>
                </div>
                <Show when={snapUrl()}>
                  <div class="text-[10px] text-sea-400">Link length: {snapUrl().length.toLocaleString()} characters</div>
                </Show>
              </div>
            </Show>

            <div class="flex flex-wrap gap-2 border-t border-sea-200 pt-3 dark:border-sea-800">
              <button
                class="chip border-sea-300 px-3 py-1.5 text-xs font-semibold text-sea-700 hover:border-accent-400 hover:text-accent-500 disabled:opacity-50 dark:border-sea-600 dark:text-sea-200"
                disabled={nothingSelected()}
                onClick={() => copy('text', summary())}
              >
                {copied() === 'text' ? '✓ Summary copied' : 'Copy text summary'}
              </button>
              <button
                class="chip border-sea-300 px-3 py-1.5 text-xs font-semibold text-sea-700 hover:border-accent-400 hover:text-accent-500 dark:border-sea-600 dark:text-sea-200"
                onClick={() => setShowText(!showText())}
              >
                {showText() ? 'Hide summary' : 'Preview summary'}
              </button>
              <button
                class="chip border-sea-300 px-3 py-1.5 text-xs font-semibold text-sea-700 hover:border-accent-400 hover:text-accent-500 dark:border-sea-600 dark:text-sea-200"
                onClick={() => setShowJson(!showJson())}
              >
                {showJson() ? 'Hide JSON' : tab() === 'live' ? 'Preview Gist JSON' : 'Preview JSON'}
              </button>
              <button
                class="chip ml-auto border-sea-300 px-3 py-1.5 text-xs font-semibold text-sea-700 hover:border-accent-400 hover:text-accent-500 dark:border-sea-600 dark:text-sea-200"
                onClick={() =>
                  downloadJSON(
                    `one-pace-full-backup-${new Date().toISOString().slice(0, 10)}.json`,
                    snapshotToExportJSON(buildSnapshot(name(), DEFAULT_SHARE_OPTIONS)),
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

            <Show when={showJson()}>
              <pre class="mt-3 max-h-56 overflow-auto whitespace-pre rounded-lg border border-sea-200 bg-sea-100 p-2.5 font-mono text-[10px] leading-relaxed text-sea-700 dark:border-sea-800 dark:bg-sea-950 dark:text-sea-200">
                {payloadJson()}
              </pre>
            </Show>
          </div>
        </div>
      </Show>
    </>
  );
}

/** Read-only banner/panel shown when opening `#share=...` or `#gist=<id>`. Never alters local data. */
export function SharedSnapshotView() {
  const [snap, setSnap] = createSignal<SharedSnapshot | null>(null);
  const [gistId, setGistId] = createSignal<string | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [filter, setFilter] = createSignal<'started' | 'rated' | 'all'>('started');
  const [spoilerSafe, setSpoilerSafe] = createSignal(true);
  const [expanded, setExpanded] = createSignal<Set<string>>(new Set());

  const toggleArc = (uid: string) => {
    const next = new Set(expanded());
    if (next.has(uid)) next.delete(uid);
    else next.add(uid);
    setExpanded(next);
  };

  const jumpToArc = (uid: string) => {
    if (!expanded().has(uid)) {
      const next = new Set(expanded());
      next.add(uid);
      setExpanded(next);
    }
    requestAnimationFrame(() => document.getElementById(`shared-arc-${uid}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const hasProgress = createMemo(() => {
    const s = snap();
    return !!s && (Object.keys(s.w).length > 0 || Object.keys(s.h ?? {}).length > 0);
  });
  const loadGist = async (id: string) => {
    setLoading(true);
    setLoadError(null);
    try {
      const s = await fetchGistSnapshot(id);
      setSnap(s);
      if (Object.keys(s.w).length === 0 && Object.keys(s.h ?? {}).length === 0 && Object.keys(s.r ?? {}).length > 0)
        setFilter('rated');
    } catch (e) {
      setSnap(null);
      setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const load = () => {
    const id = readGistIdFromHash();
    if (id) {
      setGistId(id);
      void loadGist(id);
      return;
    }
    setGistId(null);
    setLoadError(null);
    void readShareFromHash().then((s) => {
      setSnap(s);
      if (s && Object.keys(s.w).length === 0 && Object.keys(s.h ?? {}).length === 0 && Object.keys(s.r ?? {}).length > 0)
        setFilter('rated');
    });
  };

  onMount(() => {
    load();
    window.addEventListener('hashchange', load);
  });
  onCleanup(() => window.removeEventListener('hashchange', load));

  const data = createMemo(() => (snap() ? computeSnapshotStats(snap()!) : null));
  const shownArcs = createMemo(() => {
    const d = data();
    if (!d) return [];
    if (filter() === 'all') return d.allDetailedArcs;
    if (filter() === 'rated') return d.allDetailedArcs.filter((a) => a.ratedCount > 0 || a.seasonRating != null);
    return d.detailedArcs;
  });
  const prefsLine = createMemo(() => {
    const p = snap()?.p;
    if (!p) return null;
    const parts: string[] = [];
    if (p.canonOnly) parts.push('Main route only');
    if (p.hideNonCanon) parts.push('Non-canon hidden');
    if (p.hiddenExtras?.length) parts.push(`Hidden: ${p.hiddenExtras.join(', ')}`);
    if (p.versions?.fishman)
      parts.push(
        `Fish-Man Island: ${p.versions.fishman === 'log' ? 'One Piece Log' : p.versions.fishman === 'hybrid' ? 'Log + Pace finale' : 'One Pace'}`,
      );
    if (p.goalDate) parts.push(`Goal: ${p.goalName || 'Custom'} (${p.goalDate})`);
    return parts.length ? parts.join(' · ') : null;
  });

  const close = () => {
    clearShareHash();
    setSnap(null);
    setGistId(null);
    setLoadError(null);
  };

  return (
    <>
      <Show when={loading() && !snap()}>
        <div class="card border-2 border-accent-500/40 px-4 py-3 text-sm text-sea-500 dark:text-sea-400">
          Loading shared progress…
        </div>
      </Show>

      <Show when={loadError()}>
        {(msg) => (
          <div class="card flex flex-wrap items-center justify-between gap-2 border-2 border-red-500/40 px-4 py-3 text-sm text-red-500">
            <span>{msg()}</span>
            <button class="chip border-sea-300 text-xs text-sea-600 dark:border-sea-600 dark:text-sea-200" onClick={close}>
              Close
            </button>
          </div>
        )}
      </Show>

      <Show when={snap() && data()}>
        {(d) => (
          <section class="card space-y-4 border-2 border-accent-500/60 p-4 sm:p-5">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div class="text-[11px] font-bold uppercase tracking-widest text-accent-600 dark:text-accent-400">
                  {gistId() ? 'Live shared progress · read-only' : 'Shared progress · read-only'}
                </div>
                <h2 class="font-display text-xl font-black">
                  {snap()!.n ? `${snap()!.n}'s One Pace Voyage` : 'Shared One Pace Voyage'}
                </h2>
                <div class="text-xs text-sea-500 dark:text-sea-400">
                  {gistId() ? 'Updated ' : 'Snapshot from '}
                  {fmtDateTime(snap()!.at * 1000)}
                  {d().first != null ? ` · Started ${fmtDate(d().first!)}` : ''}
                  {d().last != null ? ` · Last watched ${fmtDate(d().last!)}` : ''}
                  {' · '}Your own progress is untouched.
                </div>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <Show when={gistId()}>
                  <a
                    href={gistPageUrl(gistId()!)}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="chip border-sea-300 text-xs font-semibold text-accent-500 hover:border-accent-400 dark:border-sea-600 dark:text-accent-300"
                  >
                    ↗ View Gist
                  </a>
                  <button
                    class="chip border-sea-300 text-xs font-semibold text-sea-700 hover:border-accent-400 hover:text-accent-500 disabled:opacity-50 dark:border-sea-600 dark:text-sea-200"
                    disabled={loading()}
                    onClick={() => void loadGist(gistId()!)}
                  >
                    {loading() ? 'Refreshing…' : '↻ Refresh'}
                  </button>
                </Show>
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

            <Show when={hasProgress()}>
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
                  <div class="text-[10px] font-semibold uppercase tracking-wide text-sea-500 dark:text-sea-400">
                    of {fmtSpan(d().minTotal)}
                  </div>
                </div>
                <div class="rounded-lg bg-sea-100 px-3 py-2 dark:bg-sea-950/60">
                  <div class="font-display text-lg font-black tabular-nums text-accent-600 dark:text-accent-300">
                    {d().totalWatched}/{d().totalEntries}
                  </div>
                  <div class="text-[10px] font-semibold uppercase tracking-wide text-sea-500 dark:text-sea-400">Entries</div>
                </div>
                <div class="rounded-lg bg-sea-100 px-3 py-2 dark:bg-sea-950/60">
                  <div class="font-display text-lg font-black tabular-nums text-accent-600 dark:text-accent-300">
                    {d().onePaceWatched}/{d().onePaceTotal}
                  </div>
                  <div class="text-[10px] font-semibold uppercase tracking-wide text-sea-500 dark:text-sea-400">One Pace eps</div>
                </div>
                <div class="rounded-lg bg-sea-100 px-3 py-2 dark:bg-sea-950/60">
                  <div class="font-display text-lg font-black tabular-nums text-teal-600 dark:text-teal-300">{fmtSpan(d().savedSoFarMin)}</div>
                  <div class="text-[10px] font-semibold uppercase tracking-wide text-sea-500 dark:text-sea-400">Saved vs anime</div>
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
                <div class="rounded-lg bg-sea-100 px-3 py-2 dark:bg-sea-950/60">
                  <div class="font-display text-lg font-black tabular-nums text-accent-600 dark:text-accent-300">~{d().chaptersSeen}</div>
                  <div class="text-[10px] font-semibold uppercase tracking-wide text-sea-500 dark:text-sea-400">Manga chapters</div>
                </div>
                <div class="rounded-lg bg-sea-100 px-3 py-2 dark:bg-sea-950/60">
                  <div class="font-display text-lg font-black tabular-nums text-accent-600 dark:text-accent-300">~{d().animeSeen}</div>
                  <div class="text-[10px] font-semibold uppercase tracking-wide text-sea-500 dark:text-sea-400">Anime episodes</div>
                </div>
              </div>
            </Show>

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
                          Trakt users give the same episodes {c().avg.toFixed(1)}
                          {Math.abs(s().avg - c().avg) >= 0.05
                            ? ` (${Math.abs(s().avg - c().avg).toFixed(1)} ${s().avg > c().avg ? 'higher' : 'lower'})`
                            : ' (the same)'}
                          .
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
                              <button
                                class="inline-flex items-center gap-1.5 rounded-md border border-sea-200 bg-white px-2 py-1 text-xs font-semibold text-sea-700 hover:border-accent-400 dark:border-sea-700 dark:bg-sea-900 dark:text-sea-200"
                                title={`Rated ${a.node.title} ${a.rating} (${word(a.rating)})${a.avg != null ? ` · episode avg ${a.avg.toFixed(2)} (${a.count} eps)` : ''}. Click to view episodes.`}
                                onClick={() => jumpToArc(a.node.uid)}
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
              </div>
            </Show>

            <div class="space-y-2 border-t border-sea-200 pt-3 dark:border-sea-800">
              <div class="flex flex-wrap items-center gap-2">
                <div class="text-[11px] font-bold uppercase tracking-widest text-sea-500 dark:text-sea-400">
                  All episodes & ratings ({d().ratingCount} total ratings)
                </div>
                <div class="ml-auto flex flex-wrap items-center gap-1.5">
                  <For each={[['started', 'Watched & rated'], ['rated', 'Rated only'], ['all', 'All arcs']] as const}>
                    {([key, label]) => (
                      <button
                        class="rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors"
                        classList={{
                          'bg-accent-500 text-white': filter() === key,
                          'text-sea-500 hover:text-sea-800 dark:text-sea-400 dark:hover:text-sea-100': filter() !== key,
                        }}
                        onClick={() => setFilter(key)}
                      >
                        {label}
                      </button>
                    )}
                  </For>
                  <button
                    class="chip border-sea-300 px-2 py-0.5 text-[11px] text-sea-600 dark:border-sea-600 dark:text-sea-300"
                    onClick={() => setSpoilerSafe(!spoilerSafe())}
                  >
                    Spoiler-safe: {spoilerSafe() ? 'On' : 'Off'}
                  </button>
                  <button
                    class="chip border-sea-300 px-2 py-0.5 text-[11px] text-sea-600 dark:border-sea-600 dark:text-sea-300"
                    onClick={() => {
                      const list = shownArcs();
                      const allOpen = list.length > 0 && list.every((a) => expanded().has(a.uid));
                      setExpanded(allOpen ? new Set<string>() : new Set(list.map((a) => a.uid)));
                    }}
                  >
                    {shownArcs().length > 0 && shownArcs().every((a) => expanded().has(a.uid)) ? 'Collapse all' : 'Expand all'}
                  </button>
                </div>
              </div>

              <div class="space-y-1.5">
                <For each={shownArcs()}>
                  {(arc) => {
                    const isOpen = () => expanded().has(arc.uid);
                    const pct = () => (arc.minTotal ? (arc.minDone / arc.minTotal) * 100 : arc.total ? (arc.done / arc.total) * 100 : 0);
                    return (
                      <div
                        id={`shared-arc-${arc.uid}`}
                        class="scroll-mt-24 overflow-hidden rounded-lg border border-sea-200 bg-sea-50/70 dark:border-sea-800 dark:bg-sea-950/40"
                      >
                        <button
                          class="flex w-full flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-left hover:bg-sea-100 dark:hover:bg-sea-900/60"
                          onClick={() => toggleArc(arc.uid)}
                          aria-expanded={isOpen()}
                        >
                          <span class="text-xs transition-transform" classList={{ 'rotate-90': isOpen() }} aria-hidden="true">
                            ▶
                          </span>
                          <span class="text-sm font-bold text-sea-800 dark:text-sea-100">{arc.title}</span>
                          <span class="text-[11px] text-sea-500 dark:text-sea-400">{arc.sagaTitle}</span>
                          <Show when={arc.seasonRating != null}>
                            <span class="inline-flex shrink-0 items-center rounded-md bg-[#ed1c24] px-1.5 py-[2px] text-[11px] font-bold leading-none text-white">
                              ♥ {arc.seasonRating}
                            </span>
                          </Show>
                          <Show when={arc.epAvg != null}>
                            <span class="inline-flex shrink-0 items-center rounded-md border border-[#ed1c24]/50 bg-[#ed1c24]/10 px-1.5 py-[2px] text-[11px] font-semibold leading-none text-[#ed1c24] dark:text-[#ff5a5f]">
                              avg {arc.epAvg!.toFixed(2)} ({arc.epAvgCount})
                            </span>
                          </Show>
                          <span class="ml-auto flex shrink-0 items-center gap-2 text-[11px] tabular-nums text-sea-500 dark:text-sea-400">
                            <Show when={arc.span}>
                              <span class="hidden sm:inline">{arc.span}</span>
                            </Show>
                            <span>{fmtDuration(arc.minDone)}/{fmtDuration(arc.minTotal)}</span>
                            <span class="font-semibold text-sea-700 dark:text-sea-200">
                              {arc.done === arc.total && arc.total > 0 ? '✓ ' : ''}
                              {arc.done}/{arc.total} ({Math.round(pct())}%)
                            </span>
                          </span>
                        </button>

                        <Show when={isOpen()}>
                          <ul class="divide-y divide-sea-200/70 border-t border-sea-200 px-3 py-1 dark:divide-sea-800/70 dark:border-sea-800">
                            <For each={filter() === 'rated' ? arc.eps.filter((e) => e.myRating != null) : arc.eps}>
                              {(ep) => (
                                <li
                                  class="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-1.5 text-xs"
                                  classList={{ 'opacity-50': ep.isAlt && !ep.done && ep.myRating == null }}
                                >
                                  <span
                                    class="w-4 shrink-0 text-center font-bold"
                                    classList={{
                                      'text-emerald-600 dark:text-emerald-400': ep.done,
                                      'text-accent-500': ep.half,
                                      'text-sea-400': !ep.done && !ep.half,
                                    }}
                                    title={ep.done ? 'Watched' : ep.half ? 'Part 1 watched' : 'Not watched'}
                                  >
                                    {ep.done ? '✓' : ep.half ? '❚❚' : '○'}
                                  </span>
                                  <span class="min-w-0 flex-1 font-medium text-sea-800 dark:text-sea-100" title={ep.fullTitle}>
                                    {spoilerSafe() ? ep.label : ep.title}
                                  </span>
                                  <Show when={ep.nonCanon}>
                                    <span class="rounded border border-fuchsia-400/50 px-1 text-[9px] uppercase text-fuchsia-700 dark:text-fuchsia-300">
                                      Non-canon
                                    </span>
                                  </Show>
                                  <Show when={ep.isAlt}>
                                    <span class="rounded border border-sea-300 px-1 text-[9px] uppercase text-sea-500 dark:border-sea-600">
                                      Alt
                                    </span>
                                  </Show>
                                  <Show when={ep.myRating != null}>
                                    <span
                                      class="inline-flex shrink-0 items-center rounded bg-[#ed1c24] px-1.5 py-[2px] text-[10px] font-bold leading-none text-white"
                                      title={`Their rating: ${ep.myRating} (${word(ep.myRating!)})`}
                                    >
                                      ♥ {ep.myRating}
                                    </span>
                                  </Show>
                                  <Show when={ep.imdb != null}>
                                    <span class="shrink-0 tabular-nums text-[10px] text-amber-600 dark:text-amber-400" title="IMDb rating">
                                      ★ {ep.imdb!.toFixed(1)}
                                    </span>
                                  </Show>
                                  <Show when={ep.trakt != null}>
                                    <span class="shrink-0 tabular-nums text-[10px] text-[#ed1c24]/80" title="Trakt community rating">
                                      T {ep.trakt!.toFixed(1)}
                                    </span>
                                  </Show>
                                  <span class="shrink-0 tabular-nums text-[10px] text-sea-400">{fmtDuration(ep.runtime)}</span>
                                  <Show when={ep.watchedAt != null}>
                                    <span class="shrink-0 tabular-nums text-[10px] text-sea-400">{fmtDate(ep.watchedAt!)}</span>
                                  </Show>
                                </li>
                              )}
                            </For>
                          </ul>
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </div>

            <Show when={prefsLine()}>
              {(line) => (
                <div class="border-t border-sea-200 pt-2 text-[11px] text-sea-400 dark:border-sea-800">
                  List settings: {line()}
                </div>
              )}
            </Show>
          </section>
        )}
      </Show>
    </>
  );
}
