import { FacebookProvider } from './facebook.provider';

describe('FacebookProvider.analytics, the day of each number', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // Meta stamps a day with the moment it ends, midnight in California: asked on
  // 11 December at 13:50 UTC, it answered a number stamped 12 December 08:00
  // UTC, which can only be the running day's.
  it('dates a number by the day it counts, not the day after', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      json: async () => ({
        data: [
          {
            name: 'page_media_view',
            values: [
              { value: 3, end_time: '2026-12-11T08:00:00+0000' },
              { value: 0, end_time: '2026-12-12T08:00:00+0000' },
            ],
          },
        ],
      }),
    } as unknown as Response);

    const [views] = await new FacebookProvider().analytics('page', 'token', 7);

    expect(views.data).toEqual([
      { total: 3, date: '2026-12-10' },
      { total: 0, date: '2026-12-11' },
    ]);
  });
});
