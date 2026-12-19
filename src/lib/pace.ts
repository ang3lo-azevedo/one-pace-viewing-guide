const DAY = 86_400_000;
/** The longest window you can pick (Preferences); Trakt history is loaded for this long. */
export const PACE_WINDOW_DAYS = 28;

export interface Play {
  /** When it was watched (ms epoch). */
  t: number;
  /** Its length in minutes. */
  min: number;
}

export interface Pace {
  /** Minutes watched per day (0 when there is no usable history). */
  perDay: number;
  /** Days the pace is measured over. */
  days: number;
  /** Plays counted. */
  plays: number;
}

/** Plays without the bulk marks: more than 3 stamped with the same minute (catching up, an import). */
export function realPlays(plays: Play[]): Play[] {
  const perMinute = new Map<number, number>();
  for (const p of plays) {
    const k = Math.floor(p.t / 60_000);
    perMinute.set(k, (perMinute.get(k) ?? 0) + 1);
  }
  return plays.filter((p) => (perMinute.get(Math.floor(p.t / 60_000)) ?? 0) <= 3);
}

/** Minutes and entries watched since each start (today, this week from Monday, this month). */
export function watchedSince(plays: Play[], now = Date.now()) {
  const d = new Date(now);
  const today = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const week = today - ((d.getDay() + 6) % 7) * DAY;
  const month = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const sum = (from: number) => {
    const ps = plays.filter((p) => p.t >= from && p.t <= now);
    return { min: ps.reduce((m, p) => m + p.min, 0), count: ps.length };
  };
  return { today: sum(today), week: sum(week), month: sum(month) };
}

/**
 * Watching pace over the last `windowDays` days (7, 14 or 28, Preferences). Many plays stamped with the same minute are a bulk
 * mark (catching up, a Trakt import), not watching, so those are left out. The pace is
 * measured over at least 3 days, so one long day isn't taken as your daily pace.
 */
export function measurePace(all: Play[], now = Date.now(), windowDays = PACE_WINDOW_DAYS): Pace {
  const real = realPlays(all.filter((p) => p.t > 1 && now - p.t <= windowDays * DAY && p.min > 0));
  if (!real.length) return { perDay: 0, days: 0, plays: 0 };
  const from = Math.min(...real.map((p) => p.t));
  const days = Math.max(3, (now - from) / DAY);
  const minutes = real.reduce((m, p) => m + p.min, 0);
  return { perDay: minutes / days, days, plays: real.length };
}
