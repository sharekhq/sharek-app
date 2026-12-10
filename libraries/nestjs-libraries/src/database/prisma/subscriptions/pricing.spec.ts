import { pricing } from './pricing';

// Automations stay off: the pricing page shows the row, and the server lets a
// run through, only for a plan with automation_runs above 0.
describe('pricing', () => {
  it.each(Object.keys(pricing))('gives %s no automation runs', (tier) => {
    expect((pricing as any)[tier].automation_runs).toBe(0);
  });

  it('has the five plans', () => {
    expect(Object.keys(pricing)).toHaveLength(5);
  });
});
