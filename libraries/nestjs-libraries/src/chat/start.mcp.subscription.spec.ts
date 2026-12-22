// startMcp wires every connection at boot; its services drag in Prisma, Mastra
// and the upload SDKs. None of that code runs here, so the modules are swapped
// for shells and the app only remembers the handler of each path.
const mockStartHTTP = jest.fn();
const mockStartSSE = jest.fn();
jest.mock('@mastra/mcp', () => ({
  MCPServer: class {
    startHTTP = mockStartHTTP;
    startSSE = mockStartSSE;
  },
}));
jest.mock('@gitroom/nestjs-libraries/chat/mastra.service', () => ({
  MastraService: class MastraService {},
}));
jest.mock('@gitroom/nestjs-libraries/chat/load.tools.service', () => ({
  LoadToolsService: class LoadToolsService {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service',
  () => ({ OrganizationService: class OrganizationService {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/oauth/oauth.service',
  () => ({
    OAuthService: class OAuthService {},
    selfHostedRelayEnabled: () => false,
  })
);
jest.mock('@gitroom/nestjs-libraries/chat/mcp.relay.service', () => ({
  McpRelayService: class McpRelayService {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/chat/connector/connector.tools.service',
  () => ({ ConnectorToolsService: class ConnectorToolsService {} })
);
jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: {
    createStorage: () => ({ publicUrl: () => 'https://media.example' }),
    processorEnabled: () => false,
    clippingEnabled: () => false,
  },
}));

// The OAuth paths ask this middleware who the token belongs to
jest.mock('./oauth-middleware', () => ({
  createOAuthMiddleware: () => async (req: any) => ({
    proceed: true,
    tokenValidation: {
      subject: req.headers.authorization.replace('Bearer ', ''),
    },
  }),
}));

import { startMcp } from './start.mcp';

type Handler = (req: any, res: any, next?: () => void) => Promise<void>;

const handlers = async (subscription: object | null) => {
  const org = { id: 'org-1', subscription };
  const services: Record<string, object> = {
    MastraService: {
      mastra: async () => ({
        getAgent: () => ({ listTools: async () => ({}) }),
      }),
    },
    LoadToolsService: { loadTools: async () => ({}) },
    OrganizationService: { getOrgByApiKey: async () => org },
    OAuthService: { getOrgByOAuthToken: async () => ({ organization: org }) },
    McpRelayService: {},
    ConnectorToolsService: { tools: () => ({}), resources: () => ({}) },
  };
  const used = new Map<string, Handler>();
  await startMcp({
    get: (service: { name: string }) => services[service.name],
    use: (paths: string | string[] | Handler, handler?: Handler) => {
      if (handler) {
        [paths as string | string[]]
          .flat()
          .forEach((path) => used.set(path, handler));
      }
    },
  } as any);
  return used;
};

const call = async (
  path: string,
  token: string,
  subscription: object | null
) => {
  const handler = (await handlers(subscription)).get(path)!;
  const res: any = {
    setHeader: jest.fn(),
    status: jest.fn().mockReturnThis(),
    send: jest.fn(),
    on: jest.fn(),
  };
  await handler(
    {
      method: 'POST',
      path: '/',
      baseUrl: path,
      originalUrl: path.replace(':id', token),
      params: { id: token },
      headers: { authorization: `Bearer ${token}` },
      rawHeaders: [],
    },
    res,
    jest.fn()
  );
  return res;
};

// The public API answers an API key only while its organization has a
// subscription; these paths take the same key.
describe('the API-key connections of the MCP server', () => {
  const settings = { ...process.env };

  beforeEach(() => {
    process.env.NEXT_PUBLIC_BACKEND_URL = 'https://dash.sharek.app/api';
    process.env.STRIPE_SECRET_KEY = 'sk_test';
  });

  afterEach(() => {
    process.env = { ...settings };
    jest.clearAllMocks();
  });

  const paths = [
    ['/mcp', 'an-api-key'],
    ['/mcp', 'pos_token'],
    ['/mcp/:id', 'an-api-key'],
    ['/sse/:id', 'an-api-key'],
    ['/message/:id', 'an-api-key'],
  ];

  it.each(paths)(
    '%s refuses %s of an organization without a subscription',
    async (path, token) => {
      const res = await call(path, token, null);

      expect(res.status).toHaveBeenCalledWith(402);
      expect(mockStartHTTP).not.toHaveBeenCalled();
      expect(mockStartSSE).not.toHaveBeenCalled();
    }
  );

  it.each(paths)('%s serves %s of one that has it', async (path, token) => {
    const res = await call(path, token, { subscriptionTier: 'PRO' });

    expect(res.status).not.toHaveBeenCalled();
    expect(
      mockStartHTTP.mock.calls.length + mockStartSSE.mock.calls.length
    ).toBe(1);
  });

  it('serves everyone where billing is not set up', async () => {
    delete process.env.STRIPE_SECRET_KEY;

    const res = await call('/mcp', 'an-api-key', null);

    expect(res.status).not.toHaveBeenCalled();
    expect(mockStartHTTP).toHaveBeenCalledTimes(1);
  });

  // The OAuth paths take the same key as a Bearer token. A connection made by
  // signing in (ChatGPT, Claude, Muse) is no API key and stays as it was.
  const oauthPaths = [
    '/mcp-oauth',
    '/mcp-oauth-dynamic',
    '/mcp-oauth-claude',
    '/mcp-oauth-chatgpt',
  ];

  it.each(oauthPaths)(
    '%s refuses an API key of an organization without a subscription',
    async (path) => {
      const res = await call(path, 'an-api-key', null);

      expect(res.status).toHaveBeenCalledWith(402);
      expect(mockStartHTTP).not.toHaveBeenCalled();
    }
  );

  it.each(oauthPaths)(
    '%s serves an API key of one that has it',
    async (path) => {
      await call(path, 'an-api-key', { subscriptionTier: 'PRO' });

      expect(mockStartHTTP).toHaveBeenCalledTimes(1);
    }
  );

  it.each(oauthPaths)(
    '%s serves a connection made by signing in',
    async (path) => {
      const res = await call(path, 'pos_token', null);

      expect(res.status).not.toHaveBeenCalled();
      expect(mockStartHTTP).toHaveBeenCalledTimes(1);
    }
  );
});
