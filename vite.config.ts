import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';
import tailwindcss from '@tailwindcss/vite';

const pkg = JSON.parse(readFileSync('./package.json', 'utf-8')) as { version: string };
const baseVersion = pkg.version.split('.').slice(0, 2).join('.');
const commit = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf-8' }).trim();
  } catch {
    return process.env.GITHUB_SHA?.slice(0, 7) ?? 'dev';
  }
})();
const commitCount = (() => {
  try {
    return execSync('git rev-list --count HEAD', { encoding: 'utf-8' }).trim();
  } catch {
    return null;
  }
})();
const version = commitCount ? `${baseVersion}.${commitCount}` : pkg.version;
const builtAt = `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const changelog = (() => {
  try {
    const raw = execSync('git log -n 50 --pretty=format:%h%x1f%ad%x1f%s --date=short', { encoding: 'utf-8' }).trim();
    if (!raw) return [];
    return raw.split('\n').map((line) => {
      const [hash = '', date = '', message = ''] = line.split('\x1f');
      return { hash, date, message };
    });
  } catch {
    return [];
  }
})();

// Relative base so the site works on GitHub Pages project sites (/<repo>/)
// regardless of repository name, and under any sub-path.
export default defineConfig({
  base: './',
  plugins: [solid(), tailwindcss()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_COMMIT__: JSON.stringify(commit),
    __APP_BUILT_AT__: JSON.stringify(builtAt),
    __APP_CHANGELOG__: JSON.stringify(changelog),
  },
  build: {
    target: 'es2020',
  },
});
