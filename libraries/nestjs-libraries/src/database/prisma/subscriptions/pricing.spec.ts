import { pricing } from './pricing';

// The server lets a run through only for a plan with automation_runs above 0.
// Upstream's limits, until Sharek sets its own before launch.
describe('pricing', () => {
  it.each([
    ['FREE', 0],
    ['STANDARD', 1000],
    ['TEAM', 3000],
    ['PRO', 10000],
    ['ULTIMATE', 30000],
  ])('gives %s %i automation runs a month', (tier, runs) => {
    expect(pricing[tier].automation_runs).toBe(runs);
  });

  it('has the five plans', () => {
    expect(Object.keys(pricing)).toHaveLength(5);
  });
});
