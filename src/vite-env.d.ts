interface ChangelogEntry {
  hash: string;
  date: string;
  message: string;
}

declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;
declare const __APP_BUILT_AT__: string;
declare const __APP_CHANGELOG__: ChangelogEntry[];
