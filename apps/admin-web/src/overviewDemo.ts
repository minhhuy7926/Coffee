import { SYNTHETIC_REVENUE } from './demoFixtures';
import type { Period, Ranking, Series } from './overviewData';
import type { RevenueReport } from './api';

// Only used by the offline demo. March 15 is the last day with sample sales.
export function overviewDemo(period: Period) {
  const days = period === 'day' ? 1 : period === 'week' ? 7 : 15;
  const metrics = { ...SYNTHETIC_REVENUE.metrics };
  for (const key of Object.keys(metrics) as (keyof typeof metrics)[]) metrics[key] *= days;
  const report: RevenueReport = {
    ...SYNTHETIC_REVENUE, metrics, period,
    start_date: period === 'day' ? '2026-03-15' : period === 'week' ? '2026-03-09' : '2026-03-01',
    end_date_exclusive: period === 'month' ? '2026-04-01' : '2026-03-16',
  };
  const series = (previous: boolean): Series => {
    const hours = previous ? [100, 240, 405, 330, 220, 130, 195, 140, 220, 340, 310, 240]
      : [120, 260, 460, 395, 205, 165, 185, 175, 245, 355, 340, 365];
    const daily = previous ? [2660, 2800, 2300, 3250, 3100, 3720, 3310]
      : [2770, 3050, 2400, 3160, 3910, 4330, 3270];
    const values = period === 'day' ? [...Array<number>(6).fill(0), ...hours, ...Array<number>(6).fill(0)]
      : period === 'week' ? daily : previous ? [...daily, ...daily, ...daily, ...daily]
        : [...daily, ...daily, 3270, ...Array<number>(16).fill(0)];
    return { values: values.map(value => value * 1000), partial: false };
  };
  const ranking: Ranking = {
    read: metrics.paid_count, attempted: metrics.paid_count,
    products: [
      { name: 'Cà phê sữa đá', quantity: 27, amount: 837000 },
      { name: 'Trà đào cam sả', quantity: 19, amount: 893000 },
      { name: 'Matcha latte', quantity: 16, amount: 864000 },
      { name: 'Bạc xỉu', quantity: 12, amount: 456000 },
      { name: 'Cold brew', quantity: 5, amount: 220000 },
    ].map(p => ({ ...p, quantity: p.quantity * days, amount: p.amount * days })),
  };
  return { report, current: series(false), previous: series(true), ranking };
}
