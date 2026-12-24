import { DAILY_MODIFIER_LABELS } from '../../core/config/modes.js';
import { dailyDive, dailyRatingKey, utcDate } from '../../game/Daily.js';
import { dailyStreak } from '../../game/DailySave.js';
import { loadMissionSummaries, type MissionSummary } from '../../game/Mission.js';
import { siteName } from '../../game/Tour.js';
import { missionUrl } from '../../util/navigation.js';
import type { TileIndexEntry } from '../../util/types.js';
import type { ShellContext } from '../context.js';
import type { GameSystem } from '../System.js';
import { Disposables } from '../Disposables.js';

/** Every downloaded mission with a known depth is available for Daily selection. */
export function unlockedDailySites(
  sites: readonly MissionSummary[],
  tiles: readonly TileIndexEntry[],
): string[] {
  return sites
    .filter((s) => tiles.some((t) => t.id === s.tile) && s.depthM !== null)
    .map((s) => s.id);
}
export function createDailySystem(): GameSystem<ShellContext, unknown> {
  const cleanup = new Disposables();
  return {
    name: 'daily',
    start(ctx) {
      ctx.progress.recordDailyStreak(ctx.dailySave.get().streak);
      ctx.expose({ daily: ctx.daily });
      const { line } = ctx;
      if (!line) return;
      let missions: MissionSummary[] = [];
      void loadMissionSummaries().then((list) => {
        missions = list;
        refresh();
      });
      let display = '';
      const refresh = () => {
        const date = utcDate();
        const dive = dailyDive(date, unlockedDailySites(missions, ctx.index));
        if (!dive) {
          display = '';
          line.setDaily(null);
          return;
        }
        const best = ctx.progress.rating(dailyRatingKey(dive));
        const streak = dailyStreak(ctx.dailySave.get(), date);
        const key = `${date}/${dive.site}/${best}/${streak}`;
        if (key === display) return;
        display = key;
        const label = [
          siteName(dive.site),
          DAILY_MODIFIER_LABELS[dive.modifier].toLowerCase(),
          best ? `${best} of 3 stars` : '',
          streak > 1 ? `${streak} days in a row` : '',
        ];
        line.setDaily(label.filter(Boolean).join(', '), () => {
          const url = new URL(missionUrl(ctx.shellBaseHref(), dive.site));
          url.searchParams.set('daily', date);
          ctx.launch(url.toString());
        });
      };
      // The day rolls over at UTC midnight.
      const timer = window.setInterval(refresh, 30_000);
      cleanup.add(() => window.clearInterval(timer));
      cleanup.add(ctx.progress.onChange(refresh));
    },
    dispose: () => cleanup.dispose(),
  };
}
