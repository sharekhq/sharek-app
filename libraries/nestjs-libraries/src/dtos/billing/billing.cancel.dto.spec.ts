// What the backend's global ValidationPipe({ transform: true }) runs on POST /billing/cancel's body.
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BillingCancelDto } from './billing.cancel.dto';

const failures = async (body: Record<string, unknown>) =>
  (await validate(plainToInstance(BillingCancelDto, body))).map(
    (error) => error.property
  );

describe('BillingCancelDto', () => {
  it.each([
    ['no feedback', { cancel: true }],
    ['a reactivation', { cancel: false }],
    ['feedback', { cancel: true, feedback: 'Too expensive for us' }],
    ['2000 characters', { cancel: true, feedback: 'a'.repeat(2000) }],
  ])('accepts %s', async (_name, body) => {
    expect(await failures(body)).toEqual([]);
  });

  // A refusal is a 400, and the cancellation would not happen.
  it('refuses feedback over 2000 characters', async () => {
    expect(
      await failures({ cancel: true, feedback: 'a'.repeat(2001) })
    ).toEqual(['feedback']);
  });

  it('refuses feedback that is not text', async () => {
    expect(await failures({ cancel: true, feedback: 12 })).toEqual([
      'feedback',
    ]);
  });
});
