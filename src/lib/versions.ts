/**
 * Interchangeable versions of a section. Groups (or whole nodes) in data.json carry
 * `version: "<set>:<value>"`; the value you pick is the main route and the others become
 * optional alternatives. Applied when the guide loads (see guide.ts), so changing one
 * reloads the page (keeping your place, see restore.ts).
 */
export interface VersionSet {
  key: string;
  label: string;
  options: { value: string; label: string; title?: string }[];
  default: string;
  /** The picked version is part of the canon route (otherwise it keeps its own flags). */
  canon?: boolean;
  /** Hidden together with "Filler & Fun Pace" whichever version you pick. */
  filler?: boolean;
  /** Not two versions of a section but where one is placed (applied in guide.ts). */
  placement?: boolean;
  /** Optional content you watch or skip: "skip" hides the section and its pause (applied in guide.ts). */
  optional?: boolean;
  hint?: string;
}

export const VERSION_SETS: VersionSet[] = [
  {
    key: 'fishman',
    label: 'Fish-Man Island',
    default: 'log',
    canon: true,
    options: [
      { value: 'log', label: 'One Piece Log', title: 'The official 21-episode remaster' },
      { value: 'onepace', label: 'One Pace', title: 'The One Pace edit (Return to Sabaody and Fish-Man Island)' },
    ],
  },
  {
    key: 'adventures',
    label: 'The Adventures of the Straw Hats',
    // One Pace tells the same cover stories in one episode (23 min vs 1h 36m).
    default: 'onepace',
    canon: true,
    options: [
      { value: 'original', label: 'Original anime', title: 'Episodes 453-456 in full' },
      { value: 'onepace', label: 'One Pace', title: 'One Pace\'s single-episode cut' },
      { value: 'both', label: 'Both', title: 'The original episodes, then One Pace\'s cut, to see which parts come from the manga' },
    ],
  },
  {
    key: 'g8',
    label: 'G-8',
    default: 'funpace',
    filler: true,
    options: [
      { value: 'funpace', label: 'Fun Pace', title: 'Paced cut of the filler' },
      { value: 'original', label: 'Original anime', title: 'The full original anime episodes' },
      { value: 'skip', label: 'Skip', title: 'Hide the G-8 filler arc' },
    ],
  },
  {
    key: 'boatpiece',
    label: 'Brook\'s Struggle (Episode 384)',
    default: 'funpace',
    filler: true,
    options: [
      { value: 'funpace', label: 'Fun Pace', title: 'Paced cut of the filler' },
      { value: 'original', label: 'Original anime', title: 'The full original anime episode' },
      { value: 'skip', label: 'Skip', title: "Hide Brook's Struggle (Episode 384)" },
    ],
  },
  {
    key: 'wano',
    label: 'Wano: Onigashima',
    default: 'onepace',
    canon: true,
    options: [
      { value: 'onepace', label: 'One Pace Raid, then Paced', title: 'Onigashima Raid 01-31, then Onigashima Paced from 29' },
      { value: 'paced', label: 'Onigashima Paced', title: 'Onigashima Raid 01-11, then Onigashima Paced from 01' },
    ],
  },
  {
    key: 'egghead',
    label: 'Egghead: the end',
    default: 'onepace',
    canon: true,
    options: [
      { value: 'onepace', label: 'One Pace, then Kuma Cut', title: 'Egghead 01-22, then Kuma Cut from 04' },
      { value: 'kuma', label: 'Kuma Cut', title: 'Egghead 01-20, then Kuma Cut from 01' },
    ],
  },
  {
    key: 'monsters',
    label: 'Monsters',
    default: 'inside',
    placement: true,
    options: [
      { value: 'inside', label: 'Inside Thriller Bark 13', title: 'Pause the episode at 06:40, watch it, skip its last minute' },
      { value: 'after', label: 'After Thriller Bark', title: 'Watch it in full after the arc' },
    ],
  },
  {
    key: 'strongworld',
    label: 'Strong World',
    default: 'thriller-bark',
    options: [
      { value: 'thriller-bark', label: 'After Thriller Bark', title: 'Episode 0, then the film' },
      { value: 'post-war', label: 'After Post-War', title: 'Episode 0, then the film' },
    ],
  },
  {
    key: 'scene491',
    label: 'Episode 491 scene',
    default: 'watch',
    optional: true,
    options: [
      { value: 'watch', label: 'Watch', title: 'Pause Post-War 01 at 22:33 for a one-minute anime-only scene' },
      { value: 'skip', label: 'Skip', title: 'Hide it and play Post-War 01 straight through' },
    ],
  },
  {
    key: 'asl',
    label: 'ASL childhood filler',
    default: 'watch',
    optional: true,
    options: [
      { value: 'watch', label: 'Watch', title: 'Pause Post-War 03 at 19:53 for Episodes 497–499 and Episode 500 up to 07:37' },
      { value: 'skip', label: 'Skip', title: 'Hide the ASL filler and play Post-War 03 straight through' },
    ],
  },
  {
    key: 'ep506',
    label: 'Episode 506 filler',
    default: 'watch',
    optional: true,
    options: [
      { value: 'watch', label: 'Watch', title: "Show Episode 506: The Straw Hats' Reactions between Post-War 05 and 06" },
      { value: 'skip', label: 'Skip', title: 'Hide Episode 506' },
    ],
  },
  {
    key: 'zAmbition',
    label: "Z's Ambition filler",
    default: 'watch',
    optional: true,
    options: [
      { value: 'watch', label: 'Watch', title: 'Show episodes 575–578 before Glorious Island and Film Z' },
      { value: 'skip', label: 'Skip', title: "Hide Z's Ambition" },
    ],
  },
  {
    key: 'caesar',
    label: "Caesar's Retrieval filler",
    default: 'watch',
    optional: true,
    options: [
      { value: 'watch', label: 'Watch', title: 'Show episodes 626–628 in Punk Hazard' },
      { value: 'skip', label: 'Skip', title: "Hide Caesar's Retrieval" },
    ],
  },
  {
    key: 'marineRookies',
    label: 'Marine Rookies filler',
    default: 'watch',
    optional: true,
    options: [
      { value: 'watch', label: 'Watch', title: 'Show episodes 780–782 in Whole Cake Island' },
      { value: 'skip', label: 'Skip', title: 'Hide Marine Rookies' },
    ],
  },
  {
    key: 'scene954',
    label: 'Episode 954 scene',
    default: 'watch',
    optional: true,
    options: [
      { value: 'watch', label: 'Watch', title: 'Pause Wano 28 at 13:39 for the anime-only scene (05:40–07:44)' },
      { value: 'skip', label: 'Skip', title: 'Hide it and play Wano 28 straight through' },
    ],
  },
  {
    key: 'scene994',
    label: 'Episode 994 scene',
    default: 'watch',
    optional: true,
    options: [
      { value: 'watch', label: 'Watch', title: 'Show the anime-only scene (11:00–18:28) between Wano 47 and 48' },
      { value: 'skip', label: 'Skip', title: 'Hide it' },
    ],
  },
  {
    key: 'endOfWanoFiller',
    label: 'End of Wano 03.5 filler',
    default: 'watch',
    optional: true,
    options: [
      { value: 'watch', label: 'Watch', title: 'Show End of Wano 03.5 (Episode 1084) after End of Wano 03' },
      { value: 'skip', label: 'Skip', title: 'Hide it' },
    ],
  },
];

export const versionSet = new Map(VERSION_SETS.map((s) => [s.key, s]));
export type Versions = Record<string, string>;

/** Picked versions from saved prefs (including the older fishmanVersion / fillerVersion). */
export function readVersions(saved: any): Versions {
  const out: Versions = Object.fromEntries(VERSION_SETS.map((s) => [s.key, s.default]));
  if (saved?.fishmanVersion) out.fishman = saved.fishmanVersion;
  if (saved?.fillerVersion) out.g8 = out.boatpiece = saved.fillerVersion;
  for (const [k, v] of Object.entries(saved?.versions ?? {}))
    if (versionSet.get(k)?.options.some((o) => o.value === v)) out[k] = v as string;
  return out;
}
