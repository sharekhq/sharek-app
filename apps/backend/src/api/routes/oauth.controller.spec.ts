// The controller's imports pull in Prisma, the media service and the MCP relay;
// none of that code runs here, so those modules are swapped for shells (same
// pattern as users.controller.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/oauth/oauth.service',
  () => ({ OAuthService: class {} })
);
jest.mock('@gitroom/nestjs-libraries/chat/mcp.relay.service', () => ({
  McpRelayService: class {},
}));

import { OAuthController } from './oauth.controller';

const makeController = (app: object) =>
  new OAuthController(
    {
      validateAuthorizationRequest: jest.fn().mockResolvedValue(app),
      allowsSelfHosted: jest.fn().mockReturnValue(false),
    } as unknown as ConstructorParameters<typeof OAuthController>[0],
    {} as unknown as ConstructorParameters<typeof OAuthController>[1]
  );

const query = {
  client_id: 'client-1',
  state: 'state-1',
} as unknown as Parameters<OAuthController['authorize']>[0];

// The consent page is public: the app's media row holds the organization that
// owns it, and the app row its client secret.
describe('OAuthController.authorize', () => {
  it("answers with the app's picture path only, not the rest of its media row or the secret", async () => {
    const controller = makeController({
      name: 'App',
      description: 'An app',
      clientId: 'client-1',
      clientSecret: 'encrypted-secret',
      redirectUrl: 'https://app.example/callback',
      picture: {
        id: 'media-1',
        path: 'https://media.example/app.png',
        organizationId: 'org-1',
        organization: { id: 'org-1', apiKey: 'api-key' },
      },
    });

    await expect(controller.authorize(query)).resolves.toEqual({
      app: {
        name: 'App',
        description: 'An app',
        picture: { path: 'https://media.example/app.png' },
        clientId: 'client-1',
        redirectUrl: 'https://app.example/callback',
      },
      state: 'state-1',
      selfHosted: false,
      selfHostedEmail: false,
    });
  });

  it('answers a null picture for an app without one', async () => {
    const controller = makeController({
      name: 'App',
      description: 'An app',
      clientId: 'client-1',
      redirectUrl: 'https://app.example/callback',
      picture: null,
    });

    await expect(controller.authorize(query)).resolves.toMatchObject({
      app: { picture: null },
    });
  });
});
