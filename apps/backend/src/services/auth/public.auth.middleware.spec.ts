// The middleware's services pull in Prisma and the social providers; none of
// that code runs here, so the modules are swapped for shells (same pattern as
// auth.middleware.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service',
  () => ({ OrganizationService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/oauth/oauth.service',
  () => ({ OAuthService: class {} })
);
jest.mock('@gitroom/nestjs-libraries/sentry/initialize.sentry', () => ({
  setSentryUserContext: jest.fn(),
}));

import { PublicAuthMiddleware } from './public.auth.middleware';

type Deps = ConstructorParameters<typeof PublicAuthMiddleware>;

const organization = { id: 'org-1', subscription: {} };

const ask = async (token: string, authorization: object | null) => {
  const req = { headers: { authorization: token } } as any;
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  } as any;
  const next = jest.fn();

  await new PublicAuthMiddleware(
    {
      getOrgByApiKey: jest.fn().mockResolvedValue(organization),
    } as unknown as Deps[0],
    {
      getOrgByOAuthToken: jest.fn().mockResolvedValue(authorization),
    } as unknown as Deps[1]
  ).use(req, res, next);

  return { req, res, next };
};

// GHSA-2wv3-948f-v7p5: an app's token carries the role of the member who
// approved it, never more; the organization's own API key stays its owner's.
describe('PublicAuthMiddleware, the role a request gets', () => {
  it.each(['USER', 'ADMIN', 'SUPERADMIN'])(
    "gives an app's token its member's role, %s",
    async (role) => {
      const { req, next } = await ask('pos_token', {
        organization,
        userId: 'user-1',
        role,
      });

      expect(next).toHaveBeenCalled();
      expect(req.org.users).toEqual([{ users: { role } }]);
      expect(req.oauthUserId).toBe('user-1');
    }
  );

  it("gives the organization's API key the owner's role", async () => {
    const { req, next } = await ask('api-key', null);

    expect(next).toHaveBeenCalled();
    expect(req.org.users).toEqual([{ users: { role: 'SUPERADMIN' } }]);
  });

  it('refuses a token whose member left', async () => {
    const { res, next } = await ask('pos_token', null);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });
});
