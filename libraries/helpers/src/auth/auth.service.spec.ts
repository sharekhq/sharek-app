import { AuthService } from './auth.service';

// Stored passwords were hashed by bcrypt 5.1.1, as this one was. They must keep
// verifying across a bcrypt update, and a new hash must keep the format an
// older bcrypt reads, so a rollback still signs everyone in.
const PASSWORD = 'sharek-bcrypt5-fixture';
const BCRYPT5_HASH =
  '$2b$10$Fx9PmGkMwOwZ.aHwLi/NQeGDE3fSS8w1i8FElegrtk3MNGCLtsLjC';

describe('AuthService passwords', () => {
  it('verifies a hash that bcrypt 5 wrote', () => {
    expect(AuthService.comparePassword(PASSWORD, BCRYPT5_HASH)).toBe(true);
    expect(AuthService.comparePassword('wrong', BCRYPT5_HASH)).toBe(false);
  });

  it('hashes in the $2b$ format at cost 10', () => {
    const hash = AuthService.hashPassword('p');
    expect(hash).toMatch(/^\$2b\$10\$[./A-Za-z0-9]{53}$/);
    expect(AuthService.comparePassword('p', hash)).toBe(true);
    expect(AuthService.comparePassword('q', hash)).toBe(false);
  });
});

// A session signed before the user's sessionsValidAfter is refused. iat is in
// whole seconds.
describe('AuthService.issuedBefore', () => {
  const validAfter = new Date('2026-12-01T10:00:00.900Z');
  const iat = (iso: string) => Date.parse(iso) / 1000;

  it('refuses a token signed before the date', () => {
    expect(
      AuthService.issuedBefore({ iat: iat('2026-12-01T09:59:59Z') }, validAfter)
    ).toBe(true);
  });

  it('accepts a token signed in the same second as the date', () => {
    expect(
      AuthService.issuedBefore({ iat: iat('2026-12-01T10:00:00Z') }, validAfter)
    ).toBe(false);
  });

  it.each([
    ['no date yet', null],
    ['no date at all', undefined],
  ])('accepts any token when the user has %s', (_name, date) => {
    expect(AuthService.issuedBefore({ iat: 1 }, date)).toBe(false);
  });

  it('refuses a token that carries no signing time once a date is set', () => {
    expect(AuthService.issuedBefore({}, validAfter)).toBe(true);
  });
});
