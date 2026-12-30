import { createSignal, Show } from 'solid-js';
import { config } from '../config';
import { DEFAULT_OPTIONS, encodeOptions } from '../lib/addon';
import { prefs } from '../store/prefs';

/** The guide's Stremio / AIOStreams addon, as a link carrying the current preferences. */
export default function AddonLink() {
  const [hideNames, setHideNames] = createSignal(false);
  const [sagas, setSagas] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  const link = () => {
    const options = encodeOptions({
      versions: { ...DEFAULT_OPTIONS.versions, ...prefs.versions },
      liveAction: prefs.liveActionPlacement,
      hidden: prefs.hiddenExtras,
      canonOnly: prefs.canonOnly,
      hideNonCanon: prefs.hideNonCanon,
      seasons: sagas() ? 'saga' : 'arc',
      splitFinalSaga: prefs.splitFinalSaga,
      rating: prefs.ratingsShown === 'trakt' ? 'trakt' : 'imdb',
      hideNames: hideNames(),
    });
    return `${config.addonUrl}${options && `/${options}`}/manifest.json`;
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* no clipboard: the link is shown to copy by hand */
    }
  };
  return (
    <Show when={config.addonUrl}>
      <div class="border-t border-sea-200/70 py-3 dark:border-sea-800/70">
        <div class="mb-1 text-sm font-semibold text-sea-800 dark:text-sea-100">This guide as an addon</div>
        <div class="flex gap-2">
          <input
            readonly
            value={link()}
            aria-label="Addon link with your preferences"
            class="min-w-0 flex-1 rounded-md border border-sea-300 bg-transparent px-2 py-1.5 text-xs text-sea-700 dark:border-sea-600 dark:text-sea-200"
            onFocus={(e) => e.currentTarget.select()}
          />
          <button class="chip border-accent-500 bg-accent-500 text-xs font-semibold text-white" onClick={() => void copy()}>
            {copied() ? 'Copied' : 'Copy link'}
          </button>
        </div>
        <label class="mt-2 flex items-center gap-2 text-xs text-sea-600 dark:text-sea-300">
          <input type="checkbox" checked={hideNames()} onChange={(e) => setHideNames(e.currentTarget.checked)} />
          Leave out episode names (no spoilers)
        </label>
        <label class="mt-1 flex items-center gap-2 text-xs text-sea-600 dark:text-sea-300">
          <input type="checkbox" checked={sagas()} onChange={(e) => setSagas(e.currentTarget.checked)} />
          One season per saga instead of per arc
        </label>
        <p class="mt-1 text-[11px] leading-snug text-sea-500 dark:text-sea-400">
          Add this link to Stremio or AIOStreams to get the guide there as one series, with the versions, placement and extras you
          picked here. If you change them later, copy the link again and replace the old one. The Fun Pace cuts of G-8 and Brook's
          Struggle need the <a class="underline" href="https://ang3lo-azevedo.github.io/fun-pace-addon/">Fun Pace addon</a>.
        </p>
      </div>
    </Show>
  );
}
