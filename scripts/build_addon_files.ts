/**
 * The addon with the default preferences, as plain files in public/stremio/, from the list
 * scripts/build_stremio_addon.py made. Runs on every build:  node scripts/build_addon_files.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildAddon, DEFAULT_OPTIONS } from '../src/lib/addon.ts';

const out = join(import.meta.dirname, '..', 'public', 'stremio');
const files = buildAddon(JSON.parse(readFileSync(join(out, 'source.json'), 'utf-8')), DEFAULT_OPTIONS);
for (const [path, body] of Object.entries(files)) {
  const file = join(out, `${path}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(body));
}
