import { For, Show, createSignal, onCleanup, onMount } from 'solid-js';

const REPO = 'https://github.com/ang3lo-azevedo/one-pace-viewing-guide';

/** Footer version line with an interactive changelog modal generated from git history at build time. */
export default function VersionFooter() {
  const [open, setOpen] = createSignal(false);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open()) setOpen(false);
  };
  onMount(() => window.addEventListener('keydown', onKey));
  onCleanup(() => window.removeEventListener('keydown', onKey));

  return (
    <>
      <p class="mt-1 font-mono text-[11px]">
        <button
          class="font-semibold text-sea-500 hover:text-accent-500 hover:underline dark:text-sea-300 dark:hover:text-accent-400"
          onClick={() => setOpen(true)}
          title="View changelog"
        >
          v{__APP_VERSION__}
        </button>{' '}
        <Show when={__APP_COMMIT__ !== 'dev'} fallback={<span>({__APP_COMMIT__})</span>}>
          (
          <a
            href={`${REPO}/commit/${__APP_COMMIT__}`}
            target="_blank"
            rel="noopener noreferrer"
            class="text-accent-500 hover:underline dark:text-accent-400"
            title="View this commit on GitHub"
          >
            {__APP_COMMIT__}
          </a>
          )
        </Show>
        {' · '}built {__APP_BUILT_AT__}
        <Show when={__APP_CHANGELOG__.length > 0}>
          {' · '}
          <button
            class="text-accent-500 hover:underline dark:text-accent-400"
            onClick={() => setOpen(true)}
          >
            Changelog
          </button>
        </Show>
      </p>

      <Show when={open()}>
        <div
          class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 text-left backdrop-blur-[2px]"
          onClick={(e) => e.target === e.currentTarget && setOpen(false)}
        >
          <div
            class="card flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden p-4 shadow-2xl sm:p-5"
            role="dialog"
            aria-modal="true"
            aria-label="Changelog"
          >
            <div class="mb-3 flex items-center justify-between gap-2">
              <div>
                <h2 class="font-display text-lg font-black uppercase tracking-wide text-accent-600 dark:text-accent-400">
                  Changelog
                </h2>
                <p class="text-[11px] text-sea-500 dark:text-sea-400">
                  v{__APP_VERSION__} ({__APP_COMMIT__}) · built {__APP_BUILT_AT__}
                </p>
              </div>
              <button
                class="rounded-md px-2 py-1 text-sm text-sea-400 hover:bg-sea-200 hover:text-sea-700 dark:hover:bg-sea-800 dark:hover:text-sea-100"
                onClick={() => setOpen(false)}
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <ul class="min-h-0 flex-1 divide-y divide-sea-200 overflow-y-auto rounded-lg border border-sea-200 bg-sea-50/70 px-3 dark:divide-sea-800 dark:border-sea-800 dark:bg-sea-950/40">
              <For each={__APP_CHANGELOG__}>
                {(entry) => (
                  <li class="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 py-2 text-xs sm:flex-nowrap">
                    <span class="shrink-0 font-mono text-[11px] tabular-nums text-sea-400">{entry.date}</span>
                    <a
                      href={`${REPO}/commit/${entry.hash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="shrink-0 font-mono text-[11px] text-accent-500 hover:underline dark:text-accent-400"
                    >
                      {entry.hash}
                    </a>
                    <span class="min-w-0 flex-1 text-sea-700 dark:text-sea-200">{entry.message}</span>
                  </li>
                )}
              </For>
            </ul>

            <div class="mt-3 flex items-center justify-between text-[11px] text-sea-400">
              <span>Showing the latest {__APP_CHANGELOG__.length} commits</span>
              <a
                href={`${REPO}/commits/main`}
                target="_blank"
                rel="noopener noreferrer"
                class="font-semibold text-accent-500 hover:underline dark:text-accent-400"
              >
                Full history on GitHub ↗
              </a>
            </div>
          </div>
        </div>
      </Show>
    </>
  );
}
