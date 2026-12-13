import { proxyActivities } from '@temporalio/workflow';
import { UsersActivity } from '@gitroom/orchestrator/activities/users.activity';

const { syncAnalyticsPeople } = proxyActivities<UsersActivity>({
  startToCloseTimeout: '1 hour',
  taskQueue: 'main',
  retry: {
    maximumAttempts: 3,
    backoffCoefficient: 1,
    initialInterval: '2 minutes',
  },
});

// Started by hand (Temporal CLI or UI, task queue "main") after the release
// that identifies new accounts: gives every existing account its email, name
// and creation date in PostHog, and removes them for deleted accounts. Only
// the counts go through the workflow, never an email. Safe to run again.
export async function analyticsPeopleWorkflow() {
  return await syncAnalyticsPeople();
}
