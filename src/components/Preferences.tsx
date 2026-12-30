import AddonLink from './AddonLink';
import { For, Show, createSignal, type JSX } from 'solid-js';
import { prefs, setPrefs, setStremioAddon, setVersion, toggleExtra, type Prefs } from '../store/prefs';
import { prefsSyncState } from '../store/prefsSync';
import { isConnected } from '../store/trakt';
import {
  connectStremioKey,
  connectStremioLogin,
  disconnectStremio,
  isStremioConnected,
  pushAllWatchedToStremio,
  setStremioAutoSync,
  stremio,
} from '../store/stremio';
import { fmtDateTime } from '../lib/stats';
import { VERSION_SETS } from '../lib/versions';
import { LINK_LABEL } from '../lib/links';
import { EXTRA_LABELS, type ExtraCategory } from '../lib/guide';
import { CustomPace, PACES } from './VoyageHero';
import { GOALS } from './GoalLine';

/** Content kinds you can leave out (alternatives have their own choice under Versions). */
const CONTENT = (Object.keys(EXTRA_LABELS) as ExtraCategory[]).filter((c) => c !== 'alternatives');
import { wasOpen } from '../lib/restore';

interface Option<T> {
  value: T;
  label: string;
  title?: string;
}

/** One setting: name and hint on the left, its control on the right (stacked on phones). */
function Setting(props: { label: string; hint?: JSX.Element; children: JSX.Element }) {
  return (
    <div class="grid gap-x-6 gap-y-2 border-t border-sea-200/70 py-3 first:border-t-0 first:pt-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center dark:border-sea-800/70">
      <div class="min-w-0">
        <div class="text-sm font-semibold text-sea-800 dark:text-sea-100">{props.label}</div>
        <Show when={props.hint}>
          <div class="mt-0.5 text-[11px] leading-snug text-sea-500 dark:text-sea-400">{props.hint}</div>
        </Show>
      </div>
      <div class="flex flex-wrap items-center gap-1.5 sm:justify-end">{props.children}</div>
    </div>
  );
}

/** Options side by side in one pill, the picked one filled. */
function Segmented<T>(props: { options: Option<T>[]; value: T; onPick: (v: T) => void; label: string }) {
  return (
    <div class="inline-flex flex-wrap gap-0.5 rounded-lg border border-sea-200 bg-sea-100/70 p-0.5 dark:border-sea-700 dark:bg-sea-950/50" role="radiogroup" aria-label={props.label}>
      <For each={props.options}>
        {(o) => (
          <button
            class="rounded-md px-2.5 py-1 text-xs font-semibold transition-colors"
            classList={{
              'bg-accent-500 text-white shadow-sm': props.value === o.value,
              'text-sea-600 hover:bg-white hover:text-accent-600 dark:text-sea-300 dark:hover:bg-sea-800 dark:hover:text-accent-300': props.value !== o.value,
            }}
            role="radio"
            aria-checked={props.value === o.value}
            title={o.title}
            onClick={() => props.onPick(o.value)}
          >
            {o.label}
          </button>
        )}
      </For>
    </div>
  );
}

/** One preference: a label and its options. */
function Choice<T>(props: { label: string; hint?: JSX.Element; options: Option<T>[]; value: T; onPick: (v: T) => void }) {
  return (
    <Setting label={props.label} hint={props.hint}>
      <Segmented label={props.label} options={props.options} value={props.value} onPick={props.onPick} />
    </Setting>
  );
}

const TABS = [
  { id: 'watching', label: 'Watching' },
  { id: 'display', label: 'Display' },
  { id: 'content', label: 'Content' },
  { id: 'versions', label: 'Versions' },
  { id: 'progress', label: 'Progress & goal' },
  { id: 'trakt', label: 'Sync' },
] as const;
type Tab = (typeof TABS)[number]['id'];
const TAB_KEY = 'op-prefs-tab';

/** Everything about how you watch and how the guide is laid out, in one collapsible section. */
export default function Preferences() {
  // Stays open across the reload a version change needs.
  const [open, setOpen] = createSignal(wasOpen('prefs') ?? false);
  const [tab, setTab] = createSignal<Tab>((() => {
    const saved = sessionStorage.getItem(TAB_KEY);
    return TABS.some((t) => t.id === saved) ? (saved as Tab) : 'watching';
  })());
  const pickTab = (t: Tab) => {
    setTab(t);
    sessionStorage.setItem(TAB_KEY, t);
  };
  const [stremioMode, setStremioMode] = createSignal<'key' | 'login'>('key');
  const [stremioKey, setStremioKey] = createSignal('');
  const [stremioEmail, setStremioEmail] = createSignal('');
  const [stremioPass, setStremioPass] = createSignal('');
  const [stremioUiErr, setStremioUiErr] = createSignal<string | null>(null);
  return (
    <div class="card overflow-hidden" id="preferences" data-open-key={open() ? 'prefs' : undefined} data-open-title="Preferences">
      <button
        class="flex w-full items-center gap-2 px-4 py-3 text-left hover:bg-sea-100 dark:hover:bg-sea-800/40"
        data-toggle
        onClick={() => setOpen(!open())}
        aria-expanded={open()}
      >
        <span class="text-xs transition-transform" classList={{ 'rotate-90': open() }} aria-hidden="true">
          ▶
        </span>
        <span class="font-display text-sm font-extrabold uppercase tracking-wide text-accent-600 dark:text-accent-400">Preferences</span>
        <span class="ml-auto hidden truncate text-[11px] text-sea-500 sm:inline dark:text-sea-400">
          Watch on {LINK_LABEL[prefs.streamSource]} · Spoiler-safe {prefs.spoilerSafe ? 'on' : 'off'}
          {prefs.canonOnly ? ' · Extras hidden' : ''}
          {prefs.hideNonCanon ? ' · Non-canon hidden' : ''}
          {prefs.syncPrefs && isConnected() && prefsSyncState().at ? ' · Synced with Trakt' : ''}
        </span>
      </button>

      <Show when={open()}>
        <div class="border-t border-sea-200 dark:border-sea-800">
          <div class="grid grid-cols-3 gap-1 border-b border-sea-200 px-3 pt-2 sm:flex dark:border-sea-800" role="tablist" aria-label="Preference groups">
            <For each={TABS}>
              {(t) => (
                <button
                  role="tab"
                  aria-selected={tab() === t.id}
                  class="-mb-px whitespace-nowrap rounded-t-md border-b-2 px-2 py-2.5 text-xs font-semibold transition-colors sm:px-3 sm:py-2"
                  classList={{
                    'border-accent-500 text-accent-600 dark:text-accent-300': tab() === t.id,
                    'border-transparent text-sea-500 hover:text-sea-800 dark:text-sea-400 dark:hover:text-sea-100': tab() !== t.id,
                  }}
                  onClick={() => pickTab(t.id)}
                >
                  {t.label}
                </button>
              )}
            </For>
          </div>

          <div class="px-4 py-4" role="tabpanel">
            <Show when={tab() === 'watching'}>
              <Choice<Prefs['streamSource']>
                label="Watch on"
                value={prefs.streamSource}
                onPick={(v) => setPrefs('streamSource', v)}
                options={[
                  { value: 'onepace', label: 'One Pace', title: 'The red watch button opens onepace.net' },
                  { value: 'stremio', label: 'Stremio', title: 'The red watch button opens Stremio Web' },
                  { value: 'netflix', label: 'Netflix', title: 'For the Live Action' },
                  { value: 'crunchyroll', label: 'Crunchyroll', title: 'For the original anime episodes' },
                ]}
                hint="What the red watch button opens when an entry has it, otherwise One Pace or Stremio. Films and specials also get a Where to stream link."
              />
              <Choice<Prefs['stremioAddon']>
                label="Stremio addon"
                value={prefs.stremioAddon}
                onPick={setStremioAddon}
                options={[
                  { value: 'arl', label: 'onepace.arl.sh', title: 'The One Pace addon at onepace.arl.sh' },
                  { value: 'e6ip', label: 'onepace.e6ip.com', title: 'The One Pace addon at onepace.e6ip.com (P2P / Debrid), which also has the newest releases' },
                ]}
                hint="Which One Pace addon the Stremio links open. Install the same one in Stremio. Changing it reloads the page."
              />
              <AddonLink />
              <Choice<boolean>
                label="Spoiler-safe"
                value={prefs.spoilerSafe}
                onPick={(v) => setPrefs('spoilerSafe', v)}
                options={[
                  { value: true, label: 'On', title: 'Hide episode subtitles; reveal on hover' },
                  { value: false, label: 'Off', title: 'Show full episode titles' },
                ]}
                hint="Hides episode subtitles until you hover them, and the places on the world map you have not reached."
              />
              <Show when={prefs.spoilerSafe}>
                <Choice<boolean>
                  label="Titles of watched episodes"
                  value={prefs.revealWatched}
                  onPick={(v) => setPrefs('revealWatched', v)}
                  options={[
                    { value: true, label: 'Show' },
                    { value: false, label: 'Keep hidden' },
                  ]}
                  hint="Once you mark an episode watched, its full title shows."
                />
              </Show>
              <Choice<boolean>
                label="Confirm bulk marks"
                value={prefs.confirmBulk}
                onPick={(v) => setPrefs('confirmBulk', v)}
                options={[
                  { value: true, label: 'Ask first' },
                  { value: false, label: 'Just do it' },
                ]}
                hint="Mark arc, Mark saga, Catch up and Mark all."
              />
              <Choice<boolean>
                label="Catch up"
                value={prefs.catchUpExtras}
                onPick={(v) => setPrefs('catchUpExtras', v)}
                options={[
                  { value: true, label: 'Includes extras' },
                  { value: false, label: 'Main route only' },
                ]}
                hint="Whether Catch up also marks the films, specials, Live Action and filler before that point."
              />
            </Show>

            <Show when={tab() === 'display'}>
              <Choice<Prefs['theme']>
                label="Theme"
                value={prefs.theme}
                onPick={(v) => setPrefs('theme', v)}
                options={[
                  { value: 'system', label: 'System', title: 'Follow your device' },
                  { value: 'light', label: 'Light' },
                  { value: 'dark', label: 'Dark' },
                ]}
                hint="This device only."
              />
              <Choice<Prefs['openAt']>
                label="When the site opens"
                value={prefs.openAt}
                onPick={(v) => setPrefs('openAt', v)}
                options={[
                  { value: 'last', label: 'Jump to my next episode' },
                  { value: 'top', label: 'Start at the top' },
                ]}
                hint="Either way your saga, arc and episode are opened; this is whether the page also scrolls down to it. This device only."
              />
              <Choice<Prefs['ratingsShown']>
                label="Ratings shown"
                value={prefs.ratingsShown}
                onPick={(v) => setPrefs('ratingsShown', v)}
                options={[
                  { value: 'both', label: 'Both' },
                  { value: 'seriesgraph', label: 'IMDb', title: 'Only the star rating (IMDb)' },
                  { value: 'trakt', label: 'Trakt' },
                ]}
              />
              <Choice<Prefs['longTimes']>
                label="Long times"
                value={prefs.longTimes}
                onPick={(v) => setPrefs('longTimes', v)}
                options={[
                  { value: 'days', label: 'Days (12d 1h)' },
                  { value: 'hours', label: 'Hours (289h)' },
                ]}
              />
              <Choice<Prefs['liveActionPlacement']>
                label="Live Action"
                value={prefs.liveActionPlacement}
                onPick={(v) => setPrefs('liveActionPlacement', v)}
                options={[
                  { value: 'arc', label: 'Next to each arc', title: 'Watch each episode where the guide places it (some reveal things early)' },
                  { value: 'safe', label: 'When safe (by season)', title: 'Season 1 after Post-Enies Lobby, Season 2 after Dressrosa' },
                  { value: 'post-enies-lobby-arc', label: 'After Post-Enies Lobby', title: 'Watch it all once the earlier reveals are covered' },
                  { value: 'thriller-bark-arc', label: 'After Thriller Bark' },
                  { value: 'dressrosa-arc', label: 'After Dressrosa' },
                ]}
                hint="When safe (by season) puts Season 1 after Post-Enies Lobby and Season 2 after Dressrosa, so you can watch each season with no early reveals."
              />
              <Choice<boolean>
                label="Final Saga"
                value={prefs.splitFinalSaga}
                onPick={(v) => setPrefs('splitFinalSaga', v)}
                options={[
                  { value: false, label: 'One saga' },
                  { value: true, label: 'Egghead and Elbaph separate' },
                ]}
              />
            </Show>

            <Show when={tab() === 'content'}>
              <p class="mb-3 text-[11px] leading-snug text-sea-500 dark:text-sea-400">Part of your watch-through: changes the list, your percentages and the times.</p>
              <Choice<boolean>
                label="Extras"
                value={prefs.canonOnly}
                onPick={(v) => setPrefs('canonOnly', v)}
                options={[
                  { value: false, label: 'Show' },
                  { value: true, label: 'Hide' },
                ]}
                hint="Hiding them leaves only the main One Pace route: no films, specials, Live Action, filler, original anime or alternatives."
              />
              <Choice<boolean>
                label="Non-canon"
                value={prefs.hideNonCanon}
                onPick={(v) => setPrefs('hideNonCanon', v)}
                options={[
                  { value: false, label: 'Show' },
                  { value: true, label: 'Hide' },
                ]}
                hint="Hides films, filler and most specials. Canon extras like the Live Action stay."
              />
              <Setting label="Each kind of extra" hint="Tap to show or hide it.">
                <For each={CONTENT}>
                  {(cat) => {
                    const on = () => !prefs.canonOnly && !prefs.hiddenExtras.includes(cat);
                    return (
                      <button
                        class="rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors"
                        classList={{
                          'border-accent-500 bg-accent-500 text-white': on(),
                          'border-sea-300 text-sea-500 line-through decoration-1 hover:border-accent-400 dark:border-sea-600 dark:text-sea-400': !on(),
                        }}
                        aria-pressed={on()}
                        title={on() ? `Hide ${EXTRA_LABELS[cat]}` : `Show ${EXTRA_LABELS[cat]}`}
                        onClick={() => {
                          if (prefs.canonOnly) setPrefs('canonOnly', false);
                          toggleExtra(cat);
                        }}
                      >
                        {EXTRA_LABELS[cat]}
                      </button>
                    );
                  }}
                </For>
              </Setting>
            </Show>

            <Show when={tab() === 'versions'}>
              <p class="mb-3 text-[11px] leading-snug text-sea-500 dark:text-sea-400">Your main route for each of these. Changing one reloads the page, keeping your place.</p>
              <Choice<boolean>
                label="The other versions"
                value={!prefs.hiddenExtras.includes('alternatives')}
                onPick={(show) => {
                  if (show !== !prefs.hiddenExtras.includes('alternatives')) toggleExtra('alternatives');
                }}
                options={[
                  { value: true, label: 'Show as Alternative' },
                  { value: false, label: 'Hide' },
                ]}
                hint="Shown, they stay in the list tagged Alternative and never count as remaining. Also hides other alternative cuts (like the unfixed Fish-Man Island 07)."
              />
              <For each={VERSION_SETS}>
                {(set) => (
                  <Choice<string>
                    label={set.label}
                    value={prefs.versions[set.key]}
                    onPick={(v) => setVersion(set.key, v)}
                    options={set.options}
                    hint={set.options.find((o) => o.value === prefs.versions[set.key])?.title}
                  />
                )}
              </For>
            </Show>

            <Show when={tab() === 'progress'}>
              <Setting label="Pace a day" hint="For the finish dates and the goal. Auto uses your recent watching (or Trakt history).">
                <Segmented<number | null>
                  label="Pace a day"
                  options={PACES.map(([value, label]) => ({ value, label }))}
                  value={prefs.paceMinutes}
                  onPick={(v) => setPrefs('paceMinutes', v)}
                />
                <CustomPace />
              </Setting>
              <Choice<Prefs['paceWindowDays']>
                label="Auto pace averages over"
                value={prefs.paceWindowDays}
                onPick={(v) => setPrefs('paceWindowDays', v)}
                options={[
                  { value: 7, label: '7 days', title: 'Follows changes in your watching quickly' },
                  { value: 14, label: '14 days' },
                  { value: 28, label: '28 days', title: 'Steadier, slow to change' },
                ]}
                hint="Days without watching count too, so a shorter window reacts faster to how much you watch now."
              />
              <Choice<string>
                label="Goal: finish before"
                value={prefs.goalDate == null ? 'off' : GOALS.some((g) => g.date === prefs.goalDate && !prefs.goalName) ? prefs.goalDate : 'custom'}
                onPick={(v) => {
                  if (v === 'off') setPrefs({ goalDate: null, goalName: null });
                  else if (v === 'custom')
                    setPrefs({ goalDate: prefs.goalDate ?? new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10), goalName: prefs.goalName ?? 'my goal' });
                  else setPrefs({ goalDate: v, goalName: null });
                }}
                options={[
                  { value: 'off', label: 'No goal' },
                  ...GOALS.map((g) => ({ value: g.date, label: g.short, title: g.note })),
                  { value: 'custom', label: 'My own date' },
                ]}
                hint="Shows a countdown under Time left, the pace it needs, and whether yours gets you there in time."
              />
              <Show when={prefs.goalDate}>
                <Setting label="Goal date and name" hint={GOALS.find((g) => g.date === prefs.goalDate)?.note}>
                  <input
                    type="date"
                    class="rounded-md border border-sea-300 bg-transparent px-2 py-1 text-xs dark:border-sea-600"
                    value={prefs.goalDate!}
                    onChange={(e) => {
                      const v = e.currentTarget.value;
                      if (!v) return;
                      // Moving a preset's date (once it is announced) keeps its name.
                      const preset = GOALS.find((g) => g.date === prefs.goalDate);
                      setPrefs({ goalDate: v, goalName: prefs.goalName ?? (preset && v !== preset.date ? preset.short : null) });
                    }}
                    aria-label="Goal date"
                  />
                  <input
                    type="text"
                    class="w-40 rounded-md border border-sea-300 bg-transparent px-2 py-1 text-xs dark:border-sea-600"
                    placeholder={GOALS.find((g) => g.date === prefs.goalDate)?.short ?? 'Name (optional)'}
                    value={prefs.goalName ?? ''}
                    onChange={(e) => setPrefs('goalName', e.currentTarget.value.trim() || null)}
                    aria-label="Goal name"
                  />
                </Setting>
                <Choice<Prefs['goalScope']>
                  label="Goal covers"
                  value={prefs.goalScope}
                  onPick={(v) => setPrefs('goalScope', v)}
                  options={[
                    { value: 'canon', label: 'Canon route', title: 'The essentials: the main One Pace route, no films, filler or other extras' },
                    { value: 'all', label: 'Everything', title: 'Everything in your list, extras included' },
                  ]}
                />
              </Show>
            </Show>

            <Show when={tab() === 'trakt'}>
              <Show when={!isConnected()}>
                <p class="mb-3 rounded-md bg-sea-100 px-3 py-2 text-[11px] text-sea-600 dark:bg-sea-950/60 dark:text-sea-300">
                  Connect Trakt (top of the page) to use these.
                </p>
              </Show>
              <Choice<boolean>
                label="Rate on Trakt after watching"
                value={prefs.askRate}
                onPick={(v) => setPrefs('askRate', v)}
                options={[
                  { value: true, label: 'Ask me' },
                  { value: false, label: "Don't ask" },
                ]}
              />
              <Choice<boolean>
                label="Sync preferences with Trakt"
                value={prefs.syncPrefs}
                onPick={(v) => setPrefs('syncPrefs', v)}
                options={[
                  { value: true, label: 'Sync' },
                  { value: false, label: 'This device only' },
                ]}
                hint={
                  !prefs.syncPrefs
                    ? 'Keeps these the same on all your devices, in a private list on your Trakt account. The theme and where the site opens stay per device.'
                    : !isConnected()
                      ? 'Connect Trakt to sync.'
                      : prefsSyncState().error
                        ? `Could not sync with Trakt: ${prefsSyncState().error}`
                        : 'Synced through a private list on your Trakt account. Turning this on takes the preferences already saved there. The theme and where the site opens stay per device.'
                }
              />
              <p class="mt-1 mb-4 text-[11px] leading-snug text-sea-500 dark:text-sea-400">
                <b>Tip (official Stremio ↔ Trakt):</b> Connect your same Trakt account in <b>Stremio → Settings → Integrations → Trakt</b> to auto-sync official IMDb entries (original anime, movies, specials, Live Action). Custom One Pace addon episodes require the optional direct sync below.
              </p>

              <div class="border-t border-sea-200 pt-4 dark:border-sea-800">
                <div class="mb-1 flex items-center gap-2">
                  <span class="text-sm font-semibold text-sea-800 dark:text-sea-100">Stremio direct sync</span>
                  <span class="rounded border border-amber-400/50 px-1.5 py-[1px] text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                    Unofficial · Beta
                  </span>
                </div>
                <p class="mb-3 text-[11px] leading-snug text-sea-500 dark:text-sea-400">
                  Marks episodes watched directly in your Stremio account — <b>including One Pace addon episodes</b> (uses the addon picked under <b>Watching → Stremio addon</b>: <code>{prefs.stremioAddon === 'e6ip' ? 'onepace.e6ip.com' : 'onepace.arl.sh'}</code>). Short clip entries are skipped.
                </p>

                <Show when={stremioUiErr() || stremio().lastError}>
                  <p class="mb-2 rounded-md bg-red-500/10 px-3 py-2 text-[11px] text-red-500">{stremioUiErr() || stremio().lastError}</p>
                </Show>
                <Show when={stremio().lastMessage && !stremio().lastError}>
                  <p class="mb-2 rounded-md bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-600 dark:text-emerald-400">{stremio().lastMessage}</p>
                </Show>

                <Show
                  when={isStremioConnected()}
                  fallback={
                    <div class="space-y-2">
                      <div class="flex gap-1.5">
                        <button
                          class="chip text-[11px] font-semibold"
                          classList={{
                            'border-accent-500 bg-accent-500 text-white': stremioMode() === 'key',
                            'border-sea-300 text-sea-600 dark:border-sea-600 dark:text-sea-300': stremioMode() !== 'key',
                          }}
                          onClick={() => (setStremioUiErr(null), setStremioMode('key'))}
                        >
                          Use authKey (recommended)
                        </button>
                        <button
                          class="chip text-[11px] font-semibold"
                          classList={{
                            'border-accent-500 bg-accent-500 text-white': stremioMode() === 'login',
                            'border-sea-300 text-sea-600 dark:border-sea-600 dark:text-sea-300': stremioMode() !== 'login',
                          }}
                          onClick={() => (setStremioUiErr(null), setStremioMode('login'))}
                        >
                          Email & password
                        </button>
                      </div>
                      <Show when={stremioMode() === 'key'}>
                        <p class="text-[11px] text-sea-500 dark:text-sea-400">
                          In Stremio Web DevTools console, run{' '}
                          <code class="rounded bg-sea-200 px-1 py-0.5 text-[10px] dark:bg-sea-800">JSON.parse(localStorage.getItem('profile')).auth.key</code>{' '}
                          and paste it here. Stored only in this browser.
                        </p>
                        <div class="flex gap-2">
                          <input
                            type="password"
                            placeholder="Stremio authKey"
                            value={stremioKey()}
                            onInput={(e) => setStremioKey(e.currentTarget.value)}
                            class="min-w-0 flex-1 rounded-lg border border-sea-300 bg-white px-2.5 py-1.5 font-mono text-xs outline-none focus:border-accent-500 dark:border-sea-700 dark:bg-sea-950"
                          />
                          <button
                            class="btn-watch shrink-0 px-3 py-1.5 text-xs disabled:opacity-50"
                            disabled={stremio().syncing || !stremioKey().trim()}
                            onClick={async () => {
                              setStremioUiErr(null);
                              try {
                                await connectStremioKey(stremioKey());
                                setStremioKey('');
                              } catch (e) {
                                setStremioUiErr((e as Error).message);
                              }
                            }}
                          >
                            {stremio().syncing ? 'Connecting…' : 'Connect'}
                          </button>
                        </div>
                      </Show>
                      <Show when={stremioMode() === 'login'}>
                        <p class="text-[11px] text-sea-500 dark:text-sea-400">
                          Sent directly to <code>api.strem.io/api/login</code>; only the returned <code>authKey</code> is saved in this browser (password is discarded).
                        </p>
                        <div class="flex flex-wrap gap-2">
                          <input
                            type="email"
                            placeholder="Stremio email"
                            value={stremioEmail()}
                            onInput={(e) => setStremioEmail(e.currentTarget.value)}
                            class="min-w-40 flex-1 rounded-lg border border-sea-300 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-accent-500 dark:border-sea-700 dark:bg-sea-950"
                          />
                          <input
                            type="password"
                            placeholder="Password"
                            value={stremioPass()}
                            onInput={(e) => setStremioPass(e.currentTarget.value)}
                            class="min-w-40 flex-1 rounded-lg border border-sea-300 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-accent-500 dark:border-sea-700 dark:bg-sea-950"
                          />
                          <button
                            class="btn-watch shrink-0 px-3 py-1.5 text-xs disabled:opacity-50"
                            disabled={stremio().syncing || !stremioEmail().trim() || !stremioPass()}
                            onClick={async () => {
                              setStremioUiErr(null);
                              try {
                                await connectStremioLogin(stremioEmail(), stremioPass());
                                setStremioPass('');
                              } catch (e) {
                                setStremioUiErr((e as Error).message);
                              }
                            }}
                          >
                            {stremio().syncing ? 'Connecting…' : 'Sign in'}
                          </button>
                        </div>
                      </Show>
                    </div>
                  }
                >
                  <div class="space-y-2.5">
                    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-sea-600 dark:text-sea-300">
                      <span class="font-semibold text-emerald-600 dark:text-emerald-400">
                        ● Connected{stremio().email ? ` (${stremio().email})` : ''}
                      </span>
                      <Show when={stremio().lastSyncedAt}>
                        <span class="text-[11px] text-sea-400">Last synced {fmtDateTime(stremio().lastSyncedAt!)}</span>
                      </Show>
                    </div>
                    <div class="flex flex-wrap items-center gap-2">
                      <label class="flex cursor-pointer items-center gap-1.5 text-xs text-sea-600 dark:text-sea-300">
                        <input
                          type="checkbox"
                          class="h-4 w-4 accent-accent-500"
                          checked={stremio().autoSync}
                          onChange={(e) => setStremioAutoSync(e.currentTarget.checked)}
                        />
                        Auto-sync watched changes
                      </label>
                      <button
                        class="chip ml-auto border-sea-300 px-2.5 py-1 text-[11px] font-semibold text-sea-700 hover:border-accent-400 hover:text-accent-500 disabled:opacity-50 dark:border-sea-600 dark:text-sea-200"
                        disabled={stremio().syncing}
                        onClick={() => void pushAllWatchedToStremio()}
                      >
                        {stremio().syncing ? 'Syncing…' : 'Push all watched'}
                      </button>
                      <button
                        class="chip border-sea-300 px-2.5 py-1 text-[11px] font-semibold text-red-500 hover:border-red-400 dark:border-sea-600"
                        onClick={() => {
                          if (confirm('Disconnect Stremio sync on this browser? Your Stremio library will not be changed.')) disconnectStremio();
                        }}
                      >
                        Disconnect
                      </button>
                    </div>
                  </div>
                </Show>
              </div>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
}
