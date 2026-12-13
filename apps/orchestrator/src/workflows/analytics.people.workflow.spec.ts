const mockSync = jest.fn();

jest.mock('@temporalio/workflow', () => ({
  ...jest.requireActual('@temporalio/workflow'),
  proxyActivities: jest.fn(() => ({ syncAnalyticsPeople: mockSync })),
}));

import { proxyActivities } from '@temporalio/workflow';
import { analyticsPeopleWorkflow } from '@gitroom/orchestrator/workflows/analytics.people.workflow';

describe('analyticsPeopleWorkflow', () => {
  it('proxies the activity on task queue main, one hour, three attempts', () => {
    expect(proxyActivities).toHaveBeenCalledWith(
      expect.objectContaining({
        taskQueue: 'main',
        startToCloseTimeout: '1 hour',
        retry: expect.objectContaining({ maximumAttempts: 3 }),
      })
    );
  });

  it('calls the activity once with no argument and resolves its counts', async () => {
    const counts = { identified: 5, cleared: 2, failed: 1, skipped: 0 };
    mockSync.mockResolvedValue(counts);

    await expect(analyticsPeopleWorkflow()).resolves.toBe(counts);
    expect(mockSync).toHaveBeenCalledTimes(1);
    expect(mockSync).toHaveBeenCalledWith();
  });

  it('is exported by workflows/index.ts, which the worker registers', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const workflows = require('@gitroom/orchestrator/workflows/index');
    expect(typeof workflows.analyticsPeopleWorkflow).toBe('function');
  });
});
