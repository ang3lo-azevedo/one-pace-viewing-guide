import { For, Show } from 'solid-js';
import { choiceAt, guide } from '../lib/guide';
import { typeIncluded } from '../lib/filter';
import { prefs, setPrefs, setVersion, type Prefs } from '../store/prefs';
import { versionSet } from '../lib/versions';

interface Option<T> {
  value: T;
  label: string;
  title?: string;
}

/** A small inline version of a Preferences choice, shown where it applies. */
export function InlineChoice<T>(props: { label: string; options: Option<T>[]; value: T; onPick: (v: T) => void; hint?: string }) {
  return (
    <div class="flex flex-wrap items-center gap-1.5 rounded-md bg-sea-100 px-2.5 py-1.5 text-xs dark:bg-sea-900/70">
      <span class="text-[10px] font-bold uppercase tracking-wide text-sea-400">{props.label}</span>
      <For each={props.options}>
        {(o) => (
          <button
            class="rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors"
            classList={{
              'bg-accent-500 text-white': props.value === o.value,
              'border-sea-300 text-sea-500 hover:border-accent-400 hover:text-accent-500 dark:border-sea-600 dark:text-sea-300': props.value !== o.value,
            }}
            aria-pressed={props.value === o.value}
            title={o.title}
            onClick={(e) => {
              e.stopPropagation();
              props.onPick(o.value);
            }}
          >
            {o.label}
          </button>
        )}
      </For>
      <Show when={props.hint}>
        <span class="text-[11px] text-sea-400">{props.hint}</span>
      </Show>
    </div>
  );
}

const versionsByUid = new Map<string, { key: string; optionalGroup?: { group: (typeof guide.sagas)[number]['nodes'][number]['groups'][number]; node: (typeof guide.sagas)[number]['nodes'][number] } }[]>();
for (const s of guide.sagas)
  for (const n of s.nodes) {
    const seen = new Set<string>();
    const list: { key: string; optionalGroup?: { group: (typeof n.groups)[number]; node: typeof n } }[] = [];
    for (const v of [n.version, ...n.groups.map((g) => g.version)].filter(Boolean).map((v) => v!.split(':')[0])) {
      if (seen.has(v)) continue;
      seen.add(v);
      list.push({ key: v });
    }
    for (const g of n.groups) {
      if (!g.setting || seen.has(g.setting)) continue;
      const set = versionSet.get(g.setting);
      // Optional choices with afterEpisode show on that episode instead (EpisodeChoice).
      if (set?.optional && g.afterEpisode) continue;
      seen.add(g.setting);
      list.push({ key: g.setting, ...(set?.optional ? { optionalGroup: { group: g, node: n } } : {}) });
    }
    if (list.length) versionsByUid.set(n.uid, list);
  }

/** Version choices for the section they affect (Fish-Man Island, G-8, Strong World...). */
export default function VersionPicker(props: { node: { uid: string } }) {
  const visible = () =>
    (versionsByUid.get(props.node.uid) ?? []).filter(({ optionalGroup }) => {
      if (!optionalGroup) return true;
      const { group, node } = optionalGroup;
      return !(prefs.hideNonCanon && group.episodes.every((e) => e.nonCanon)) && typeIncluded(group, node);
    });
  return (
    <For each={visible()}>
      {({ key }) => {
        const set = versionSet.get(key)!;
        return (
          <InlineChoice<string>
            label={set.optional ? set.label : key === 'strongworld' || key === 'monsters' ? `Watch ${set.label}` : 'Watching'}
            value={prefs.versions[key]}
            onPick={(v) => setVersion(key, v)}
            options={set.options}
            hint={set.placement || set.optional || prefs.versions[key] === 'both' || prefs.versions[key] === 'skip' ? 'Also in Preferences.' : 'Also in Preferences. The other version stays as an alternative.'}
          />
        );
      }}
    </For>
  );
}

/** The choice for the extra that comes right after an episode (watch or skip the ASL filler, where to watch Monsters). */
export function EpisodeChoice(props: { epId: string }) {
  const at = () => {
    const c = choiceAt.get(props.epId);
    return c && !(prefs.hideNonCanon && c.group.episodes.every((e) => e.nonCanon)) && typeIncluded(c.group, c.node) ? c : null;
  };
  return (
    <Show when={at()}>
      {(c) => {
        const set = versionSet.get(c().key)!;
        return (
          <div class="mt-1.5 w-fit max-w-full">
            <InlineChoice<string> label={set.label} value={prefs.versions[set.key]} onPick={(v) => setVersion(set.key, v, [`group:${c().group.uid}`])} options={set.options} />
          </div>
        );
      }}
    </Show>
  );
}

/** Live Action placement, shown on the Live Action sections. */
export function LiveActionPicker() {
  return (
    <InlineChoice<Prefs['liveActionPlacement']>
      label="Live Action"
      value={prefs.liveActionPlacement}
      onPick={(v) => setPrefs('liveActionPlacement', v)}
      options={[
        { value: 'arc', label: 'Next to each arc' },
        { value: 'post-enies-lobby-arc', label: 'After Post-Enies Lobby' },
        { value: 'thriller-bark-arc', label: 'After Thriller Bark', title: 'Safest' },
      ]}
    />
  );
}

/** Final Saga layout, shown on the Final Saga. */
export function FinalSagaPicker() {
  return (
    <InlineChoice<boolean>
      label="Show as"
      value={prefs.splitFinalSaga}
      onPick={(v) => setPrefs('splitFinalSaga', v)}
      options={[
        { value: false, label: 'One saga' },
        { value: true, label: 'Egghead and Elbaph separate' },
      ]}
    />
  );
}
