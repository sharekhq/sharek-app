import { Logger } from '@nestjs/common';
import { automationsEnabledFor } from './automations.organizations';

const chosen = '3f1c9a52-6f0b-4c57-9d0e-1f7a2b8c4d60';
const reviewer = '8b7d2e14-0a3c-4f96-b1d5-6c9e0f2a7b38';
const other = 'c5e0b6f7-92d4-4a1b-8e63-d7f4a1c0b529';

const names = [
  'AUTOMATIONS_VERIFY_TOKEN',
  'AUTOMATIONS_WEBHOOKS_ONLY',
  'SHAREK_AUTOMATIONS_ORGANIZATIONS',
] as const;

describe('automationsEnabledFor', () => {
  const previous = names.map((name) => [name, process.env[name]] as const);
  let warn: jest.SpyInstance;

  beforeEach(() => {
    process.env.AUTOMATIONS_VERIFY_TOKEN = 'token';
    delete process.env.AUTOMATIONS_WEBHOOKS_ONLY;
    delete process.env.SHAREK_AUTOMATIONS_ORGANIZATIONS;
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    warn.mockRestore();
  });

  afterAll(() => {
    for (const [name, value] of previous) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  it('is off for everyone while automations are off for the instance', () => {
    delete process.env.AUTOMATIONS_VERIFY_TOKEN;

    expect(automationsEnabledFor(chosen, undefined)).toBe(false);
    expect(automationsEnabledFor(chosen, chosen)).toBe(false);
  });

  it('is off for everyone while only the webhooks are answered', () => {
    process.env.AUTOMATIONS_WEBHOOKS_ONLY = 'true';

    expect(automationsEnabledFor(chosen, undefined)).toBe(false);
    expect(automationsEnabledFor(chosen, chosen)).toBe(false);
  });

  it.each([undefined, '', '  '])(
    'is on for every organization without a list (%p)',
    (list) => {
      expect(automationsEnabledFor(other, list)).toBe(true);
      expect(automationsEnabledFor(undefined, list)).toBe(true);
    }
  );

  it('is on only for the organizations on the list', () => {
    process.env.SHAREK_AUTOMATIONS_ORGANIZATIONS = `${chosen},${reviewer}`;

    expect(automationsEnabledFor(chosen)).toBe(true);
    expect(automationsEnabledFor(reviewer)).toBe(true);
    expect(automationsEnabledFor(other)).toBe(false);
  });

  it('matches an entry with spaces around it or in upper case', () => {
    const list = ` ${chosen.toUpperCase()} , ${reviewer} `;

    expect(automationsEnabledFor(chosen, list)).toBe(true);
    expect(automationsEnabledFor(reviewer.toUpperCase(), list)).toBe(true);
    expect(automationsEnabledFor(other, list)).toBe(false);
  });

  it('is off when a list is set and the organization is not given', () => {
    expect(automationsEnabledFor(undefined, chosen)).toBe(false);
    expect(automationsEnabledFor('', chosen)).toBe(false);
  });

  it('is off for everyone when the list holds no organization id', () => {
    expect(automationsEnabledFor(chosen, ' , ')).toBe(false);
    expect(automationsEnabledFor(undefined, ' , ')).toBe(false);
    expect(automationsEnabledFor(chosen, 'sharek, my-account')).toBe(false);
  });

  it('names a wrong entry in the log once, and the others still work', () => {
    const list = `${chosen},${reviewer}x`;

    expect(automationsEnabledFor(chosen, list)).toBe(true);
    expect(automationsEnabledFor(other, list)).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      `SHAREK_AUTOMATIONS_ORGANIZATIONS entry "${reviewer}x" is not an organization id and will be ignored`
    );
  });

  // the list is read back from the log before automations are turned on
  it('names a wrong entry while only the webhooks are answered', () => {
    process.env.AUTOMATIONS_WEBHOOKS_ONLY = 'true';

    expect(automationsEnabledFor(chosen, `${chosen},typo`)).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"typo"'));
  });
});
