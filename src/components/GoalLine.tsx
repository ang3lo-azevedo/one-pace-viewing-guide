import { Show, createSignal, onCleanup } from 'solid-js';
import { fmtDate, fmtHours, fmtSpan, stats } from '../lib/stats';
import { prefs } from '../store/prefs';

const DAY = 86_400_000;

/** Goals you can pick in Preferences. */
export const GOALS = [
  {
    id: 'god-valley',
    name: 'One Piece Film: God Valley',
    short: 'God Valley',
    // Only "summer 2027" in Japan so far: the manga's 30th anniversary is the best guess.
    date: '2027-07-22',
    estimated: 'Out in summer 2027 in Japan. The exact day is not announced yet, so this uses the manga\'s 30th anniversary (Jul 22, 2027); change it under Preferences when it is.',
  },
] as const;

/** The goal's deadline: the start of that day, your time. */
export const goalTime = (date: string) => new Date(`${date}T00:00:00`).getTime();

/** "164d 03h 12m" until the deadline. */
function countdown(ms: number) {
  const m = Math.max(0, Math.floor(ms / 60_000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return `${d}d ${String(h).padStart(2, '0')}h ${String(m % 60).padStart(2, '0')}m`;
}

/** The goal (Preferences): a countdown, the pace it needs, and whether yours gets there in time. */
export default function GoalLine() {
  const [now, setNow] = createSignal(Date.now());
  const timer = setInterval(() => setNow(Date.now()), 30_000);
  onCleanup(() => clearInterval(timer));

  const s = stats;
  const preset = () => GOALS.find((g) => g.date === prefs.goalDate);
  const name = () => prefs.goalName || preset()?.short || 'your goal';
  const deadline = () => goalTime(prefs.goalDate!);
  const scope = () => (prefs.goalScope === 'all' ? 'everything in your list' : 'the canon route');
  const left = () => (prefs.goalScope === 'all' ? s().minLeft : s().canonMinLeft);
  const daysLeft = () => (deadline() - now()) / DAY;
  // Today's target is fixed for the day: what was left at midnight, spread over the days to go
  // (today included), so watching lowers what is left today instead of the target.
  const startOfToday = () => {
    const d = new Date(now());
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const watchedToday = () => (prefs.goalScope === 'all' ? s().recent.today.min : s().todayCanon.min);
  const daysFromToday = () => Math.max(1, Math.round((deadline() - startOfToday()) / DAY));
  const need = () => (left() + watchedToday()) / daysFromToday();
  const leftToday = () => Math.max(0, need() - watchedToday());
  const todayPct = () => (need() > 0 ? Math.min(100, (watchedToday() / need()) * 100) : 100);
  const pace = () => s().pacePerDay;
  const finish = () => (pace() > 0 ? now() + (left() / pace()) * DAY : null);
  const onTrack = () => pace() >= need();
  const paceFrom = () => (prefs.paceMinutes == null ? `Auto, last ${prefs.paceWindowDays} days` : 'your pick');
  const margin = () => Math.abs(Math.round((deadline() - finish()!) / DAY));

  return (
    <Show when={prefs.goalDate}>
      <div class="mt-2.5 flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-sea-200 pt-2.5 dark:border-sea-800">
        <span>
          <span class="text-[11px] font-bold uppercase tracking-widest text-accent-600 dark:text-accent-400">Goal</span>{' '}
          <span class="text-sea-600 dark:text-sea-300">
            Finish {scope()} before <b class="text-sea-800 dark:text-sea-50">{name()}</b>
          </span>
          <span class="text-sea-500 dark:text-sea-400" title={preset()?.estimated}>
            {' '}
            ({fmtDate(deadline())}
            {preset() ? ', estimated' : ''})
          </span>
        </span>
        <Show
          when={left() > 0}
          fallback={<b class="text-emerald-600 dark:text-emerald-400">Done, you made it before {name()}.</b>}
        >
          <Show
            when={daysLeft() > 0}
            fallback={<span class="text-sea-500 dark:text-sea-400">The date has passed. Pick a new one in Preferences.</span>}
          >
            <span class="font-mono text-sm font-bold tabular-nums text-sea-800 dark:text-sea-50" title="Time left until the goal date">
              {countdown(deadline() - now())}
            </span>
            <span class="text-sea-600 dark:text-sea-300" title={`${fmtSpan(left())} of ${scope()} left`}>
              needs <b>{fmtHours(need())}</b> a day
            </span>
            <div class="flex w-full flex-wrap items-center gap-x-3 gap-y-1">
              <span class="text-sea-600 dark:text-sea-300" title={`Today's share of ${scope()}: what was left this morning, spread over the ${daysFromToday()} days to go. Marking many at once (Catch up, an import) is not counted.`}>
                <span class="text-[11px] font-bold uppercase tracking-widest text-sea-500 dark:text-sea-400">Today</span>{' '}
                watched <b class="text-sea-800 dark:text-sea-50">{watchedToday() ? fmtHours(watchedToday()) : 'nothing yet'}</b> of{' '}
                <b class="text-sea-800 dark:text-sea-50">{fmtHours(need())}</b>
                {' · '}
                <Show
                  when={leftToday() > 0.5}
                  fallback={<b class="text-emerald-600 dark:text-emerald-400">done for today{watchedToday() - need() >= 1 ? `, ${fmtHours(watchedToday() - need())} ahead` : ''}</b>}
                >
                  <b class="text-strawhat-600 dark:text-strawhat-500">{fmtHours(leftToday())} to go</b>
                </Show>
              </span>
              <div class="h-1.5 min-w-24 flex-1 overflow-hidden rounded-full bg-sea-200 dark:bg-sea-800">
                <div
                  class="h-full rounded-full transition-all duration-500"
                  classList={{ 'bg-emerald-500': leftToday() <= 0.5, 'bg-accent-500': leftToday() > 0.5 }}
                  style={{ width: `${todayPct()}%` }}
                />
              </div>
            </div>
            <Show
              when={pace() > 0}
              fallback={<span class="text-sea-500 dark:text-sea-400">Pick a pace above to see if you are on track.</span>}
            >
              <Show
                when={onTrack()}
                fallback={
                  <span class="font-semibold text-strawhat-600 dark:text-strawhat-500">
                    Behind: at {fmtHours(pace())} a day ({paceFrom()}) you finish {fmtDate(finish()!)}, {margin()} days late. Watch{' '}
                    {fmtHours(need() - pace())} more a day to make it.
                  </span>
                }
              >
                <span class="font-semibold text-emerald-600 dark:text-emerald-400">
                  On track: at {fmtHours(pace())} a day ({paceFrom()}) you finish {fmtDate(finish()!)}, {margin()} days early.
                </span>
              </Show>
            </Show>
          </Show>
        </Show>
      </div>
    </Show>
  );
}
