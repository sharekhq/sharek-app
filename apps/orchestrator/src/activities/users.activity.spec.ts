import { UsersActivity } from '@gitroom/orchestrator/activities/users.activity';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';

describe('UsersActivity', () => {
  const setup = () => {
    const syncAnalyticsPeople = jest.fn();
    const activity = new UsersActivity({
      syncAnalyticsPeople,
    } as unknown as UsersService);
    return { activity, syncAnalyticsPeople };
  };

  it('resolves what the service resolved, calling it once with no argument', async () => {
    const { activity, syncAnalyticsPeople } = setup();
    const counts = { identified: 5, cleared: 2, failed: 1, skipped: 0 };
    syncAnalyticsPeople.mockResolvedValue(counts);

    await expect(activity.syncAnalyticsPeople()).resolves.toBe(counts);
    expect(syncAnalyticsPeople).toHaveBeenCalledTimes(1);
    expect(syncAnalyticsPeople).toHaveBeenCalledWith();
  });

  it('lets a rejection from the service propagate, so Temporal retries', async () => {
    const { activity, syncAnalyticsPeople } = setup();
    syncAnalyticsPeople.mockRejectedValue(new Error('db down'));

    await expect(activity.syncAnalyticsPeople()).rejects.toThrow('db down');
  });
});
