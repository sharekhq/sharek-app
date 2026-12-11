import dayjs from 'dayjs';
import { FacebookProvider } from './facebook.provider';

// Meta stamps a day with the moment it ends, midnight in California: asked on
// 11 December at 13:50 UTC, it answered a number stamped 12 December 08:00 UTC,
// which can only be the running day's.
describe('FacebookProvider.analytics, the days', () => {
  const answer = (values: { value: number; end_time: string }[]) =>
    jest.spyOn(global, 'fetch').mockResolvedValue({
      json: async () => ({ data: [{ name: 'page_media_view', values }] }),
    } as unknown as Response);
  const at = (now: string) => jest.useFakeTimers({ now: new Date(now) });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('dates a number by the day it counts, not the day after', async () => {
    at('2026-12-11T13:50:00Z');
    answer([
      { value: 3, end_time: '2026-12-10T08:00:00+0000' },
      { value: 1, end_time: '2026-12-11T08:00:00+0000' },
    ]);

    const [views] = await new FacebookProvider().analytics('page', 'token', 7);

    expect(views.data).toEqual([
      { total: 3, date: '2026-12-09' },
      { total: 1, date: '2026-12-10' },
    ]);
  });

  // today, hours long, against whole days: a steady page read as a 14% drop
  it('asks for finished days, the period before ending where this one starts', async () => {
    at('2026-12-11T13:50:00Z');
    const fetched = answer([]);
    const provider = new FacebookProvider();

    await provider.analytics('page', 'token', 7);
    await provider.analytics('page', 'token', 7, 7);

    const windows = fetched.mock.calls.map(([url]) => {
      const query = new URL(String(url)).searchParams;
      return ['since', 'until'].map((name) =>
        dayjs.unix(Number(query.get(name))).format('YYYY-MM-DD')
      );
    });
    expect(windows).toEqual([
      ['2026-12-03', '2026-12-10'],
      ['2026-11-26', '2026-12-03'],
    ]);
  });

  // until 08:00 UTC yesterday is still running in California
  it('leaves out a day that has not ended', async () => {
    at('2026-12-11T03:00:00Z');
    answer([
      { value: 3, end_time: '2026-12-10T08:00:00+0000' },
      { value: 1, end_time: '2026-12-11T08:00:00+0000' },
    ]);

    const [views] = await new FacebookProvider().analytics('page', 'token', 7);

    expect(views.data).toEqual([{ total: 3, date: '2026-12-09' }]);
  });
});
