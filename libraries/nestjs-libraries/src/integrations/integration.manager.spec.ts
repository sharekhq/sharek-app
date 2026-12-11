// The manager imports every social provider, and nostr.provider pulls in
// nostr-tools, which ships ESM that Jest's CommonJS transform cannot load. The
// package is only used inside provider methods, so stubbing it keeps the real
// NostrProvider — and its identifier — in the catalog these tests assert on.
// jest.mock is hoisted above the imports below.
jest.mock('nostr-tools', () => ({
  getPublicKey: () => '',
  finalizeEvent: () => ({}),
  Relay: class {},
  SimplePool: class {},
}));

import { Tool } from './tool.decorator';
import {
  IntegrationManager,
  socialIntegrationList,
} from './integration.manager';

// The two catalog filters are independent and both must apply: Sharek curates
// the add-channel screen with SHAREK_LISTED_PROVIDERS (an allow-list), upstream
// hides individual providers with HIDDEN_PROVIDERS (a deny-list).
const withEnv = async (
  env: Record<string, string | undefined>,
  run: () => Promise<string[]>
) => {
  const previous = Object.keys(env).map(
    (key) => [key, process.env[key]] as const
  );

  Object.entries(env).forEach(([key, value]) => {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  });

  try {
    return await run();
  } finally {
    previous.forEach(([key, value]) => {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    });
  }
};

const listedIdentifiers = async () =>
  (await new IntegrationManager().getAllIntegrations()).social.map(
    (p) => p.identifier
  );

describe('IntegrationManager catalog filters', () => {
  it('applies the allow-list and the hide-list together', async () => {
    const identifiers = await withEnv(
      { SHAREK_LISTED_PROVIDERS: 'tiktok,x', HIDDEN_PROVIDERS: 'x' },
      listedIdentifiers
    );

    expect(identifiers).toEqual(['tiktok']);
  });

  it('lists the whole catalog when neither variable is set', async () => {
    const identifiers = await withEnv(
      { SHAREK_LISTED_PROVIDERS: undefined, HIDDEN_PROVIDERS: undefined },
      listedIdentifiers
    );

    expect(identifiers).toEqual(socialIntegrationList.map((p) => p.identifier));
  });

  it('keeps only the allow-listed providers, in catalog order', async () => {
    const identifiers = await withEnv(
      { SHAREK_LISTED_PROVIDERS: 'tiktok,x', HIDDEN_PROVIDERS: undefined },
      listedIdentifiers
    );

    // The allow-list names them the other way round: the catalog decides the
    // order the add-channel screen shows, not the variable.
    expect(identifiers).toEqual(['x', 'tiktok']);
  });

  it('keeps upstream hide-list semantics when the allow-list is unset', async () => {
    const identifiers = await withEnv(
      { SHAREK_LISTED_PROVIDERS: undefined, HIDDEN_PROVIDERS: 'x' },
      listedIdentifiers
    );

    expect(identifiers).toEqual(
      socialIntegrationList
        .map((p) => p.identifier)
        .filter((identifier) => identifier !== 'x')
    );
  });
});

// A connect link, and the MCP connect tool, offer only the channels Sharek lists.
describe('IntegrationManager.getLinkableSocialsIntegrations', () => {
  it('offers only the allow-listed providers', async () => {
    const identifiers = await withEnv(
      { SHAREK_LISTED_PROVIDERS: 'tiktok,x', HIDDEN_PROVIDERS: undefined },
      async () => new IntegrationManager().getLinkableSocialsIntegrations()
    );

    expect(identifiers.length).toBeGreaterThan(0);
    expect(
      identifiers.filter((identifier) => !['tiktok', 'x'].includes(identifier))
    ).toEqual([]);
  });
});

// POST /integrations/function runs a provider method by name with the
// channel's stored token as its first argument (CVE-2026-115931), so only @Tool
// methods and the ones marked @DashboardFunction may run that way.
describe('IntegrationManager.isDashboardCallable', () => {
  const manager = new IntegrationManager();
  const callable = (identifier: string, method: string) =>
    manager.isDashboardCallable(
      manager.getSocialIntegration(identifier),
      method
    );

  it.each([
    // reads a local file when its first argument is not a URL
    ['lemmy', 'readOrFetch'],
    ['lemmy', 'mediaSize'],
    ['lemmy', 'constructor'],
    ['lemmy', 'doesNotExist'],
    // a field, not a method
    ['lemmy', 'identifier'],
    // a plain method, neither a tool nor marked
    ['x', 'post'],
  ])('refuses %s %s', (identifier, method) => {
    expect(callable(identifier, method)).toBe(false);
  });

  it('refuses the media readers on every provider', () => {
    const offenders = socialIntegrationList.flatMap((provider) =>
      ['readOrFetch', 'mediaSize', 'mediaChunk', 'mediaStream']
        .filter((method) => manager.isDashboardCallable(provider, method))
        .map((method) => `${provider.identifier} ${method}`)
    );

    expect(offenders).toEqual([]);
  });

  // Every function the frontend calls through the route, re-derived on
  // 2026-10-26 from the useCustomProviderFunction callers, the continue
  // providers' endpoints, the LinkedIn company lookup and the TikTok panel. A
  // sync that drops a mark fails here before the picker answers "Function not
  // found" in the composer.
  it.each([
    ['devto', 'tags'],
    ['devto', 'organizations'],
    ['discord', 'channels'],
    ['dribbble', 'teams'],
    ['hashnode', 'publications'],
    ['hashnode', 'tags'],
    ['instagram', 'audioSearch'],
    ['instagram', 'pages'],
    ['lemmy', 'subreddits'],
    ['listmonk', 'list'],
    ['listmonk', 'templates'],
    ['medium', 'publications'],
    ['mewe', 'groups'],
    // a @Tool
    ['pinterest', 'boards'],
    ['reddit', 'restrictions'],
    ['reddit', 'subreddits'],
    ['skool', 'groups'],
    ['skool', 'label'],
    ['slack', 'channels'],
    ['tiktok-business', 'locationSearch'],
    ['tiktok-business', 'musicSearch'],
    ['wrapcast', 'subreddits'],
    ['whop', 'companies'],
    ['whop', 'experiences'],
    ['wordpress', 'postTypes'],
    ['wordpress', 'categoriesList'],
    ['wordpress', 'tagsList'],
    // marked
    ['facebook', 'pages'],
    ['gmb', 'pages'],
    ['tumblr', 'pages'],
    ['youtube', 'pages'],
    ['linkedin-page', 'companies'],
    ['linkedin', 'company'],
    // LinkedinProvider's mark, inherited
    ['linkedin-page', 'company'],
    // the fork's TikTok panel
    ['tiktok', 'creatorInfo'],
  ])('lets the dashboard run %s %s', (identifier, method) => {
    expect(callable(identifier, method)).toBe(true);
  });

  // /integrations/mentions always runs mention, which SocialAbstract marks.
  it('lets the dashboard run mention on every provider', () => {
    const refused = socialIntegrationList
      .filter((provider) => !manager.isDashboardCallable(provider, 'mention'))
      .map((provider) => provider.identifier);

    expect(refused).toEqual([]);
  });
});

// Characterization of the decorated helpers of every provider, taken before the
// lookups are exposed to ChatGPT: the catalog must not change when they are.
describe('IntegrationManager.getAllTools', () => {
  it('lists every provider with its decorated helpers', () => {
    expect(new IntegrationManager().getAllTools()).toMatchSnapshot();
  });
});

// The fixtures are decorated classes that stand in for a provider (and a child
// of it) in the manager's catalog: they exercise the decorator and the
// inheritance independently of the real providers.
class LookupParent {
  identifier = 'lookup-parent';

  @Tool({
    description: 'Plain helper',
    dataSchema: [{ key: 'id', type: 'string', description: 'An id' }],
    lookup: {
      name: 'list_things',
      title: 'List things',
      description: 'Lists the things',
      optionalFields: ['id'],
    },
  })
  things() {}

  @Tool({ description: 'No lookup here', dataSchema: [] })
  plain() {}
}

class LookupChild extends LookupParent {
  identifier = 'lookup-child';
}

describe('IntegrationManager.getAllLookups', () => {
  const fixtures = [new LookupParent(), new LookupChild()] as any[];
  const manager = new IntegrationManager();

  beforeAll(() => socialIntegrationList.push(...fixtures));
  afterAll(() => socialIntegrationList.splice(-fixtures.length));

  const expected = {
    methodName: 'things',
    dataSchema: [{ key: 'id', type: 'string', description: 'An id' }],
    name: 'list_things',
    title: 'List things',
    description: 'Lists the things',
    optionalFields: ['id'],
  };

  it('returns the lookup of a decorated method that declares one', () => {
    expect(manager.getAllLookups()['lookup-parent']).toEqual([expected]);
  });

  it('lets a child class inherit its parent lookup', () => {
    expect(manager.getAllLookups()['lookup-child']).toEqual([expected]);
  });

  it('gives no lookup entry to a tool without a lookup', () => {
    expect(
      manager
        .getAllLookups()
        ['lookup-parent'].some((lookup) => lookup.methodName === 'plain')
    ).toBe(false);
  });

  it('keeps lookup out of the custom:tool metadata', () => {
    const tools = manager.getAllTools()['lookup-parent'];

    expect(tools.map((tool) => Object.keys(tool))).toEqual([
      ['methodName', 'description', 'dataSchema'],
      ['methodName', 'description', 'dataSchema'],
    ]);
  });

  it('lists an empty array for providers without lookups', () => {
    expect(
      manager.getAllLookups()[socialIntegrationList[0].identifier]
    ).toEqual([]);
  });
});

// The ChatGPT toolset is built from the providers' own @Tool declarations, so
// every declaration has to carry a lookup that reads well to a model.
describe('provider lookup declarations', () => {
  const manager = new IntegrationManager(null as any, null as any);
  const tools = manager.getAllTools();
  const lookups = manager.getAllLookups();

  // A declaration is the prototype that owns the method plus the method name,
  // so a child provider inheriting a method is not a second declaration.
  const ownerOf = (identifier: string, methodName: string) => {
    let proto = socialIntegrationList.find(
      (provider) => provider.identifier === identifier
    )!.constructor.prototype;

    while (!Object.prototype.hasOwnProperty.call(proto, methodName)) {
      proto = Object.getPrototypeOf(proto);
    }

    return proto;
  };

  const declarations = new Map<
    any,
    Map<string, (typeof lookups)[string][number]>
  >();

  Object.entries(lookups).forEach(([identifier, list]) =>
    list.forEach((lookup) => {
      const owner = ownerOf(identifier, lookup.methodName);
      const byMethod = declarations.get(owner) || new Map();
      byMethod.set(lookup.methodName, lookup);
      declarations.set(owner, byMethod);
    })
  );

  const all = [...declarations.values()].flatMap((byMethod) => [
    ...byMethod.values(),
  ]);

  it('gives every @Tool method a lookup', () => {
    const missing = Object.entries(tools).flatMap(([identifier, list]) =>
      list
        .filter(
          (tool) =>
            !lookups[identifier].some(
              (lookup) => lookup.methodName === tool.methodName
            )
        )
        .map((tool) => `${identifier}.${tool.methodName}`)
    );

    expect(missing).toEqual([]);
  });

  it('declares exactly 27 lookups', () => {
    expect(all).toHaveLength(27);
  });

  it('keeps every name unique per declaration', () => {
    const names = all.map((lookup) => lookup.name);

    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
  });

  it('writes names in snake_case starting with a lookup verb', () => {
    all.forEach((lookup) => {
      expect(lookup.name).toMatch(/^[a-z]+(_[a-z0-9]+)+$/);
      expect(lookup.name).toMatch(/^(list|search|find|get)_/);
    });
  });

  it('keeps internal and steering words out of name, title and description', () => {
    const banned =
      /\b(postiz|mcp|integration|trigger|schema|tool|instead|prefer|better|never|always)\b/i;

    all.forEach((lookup) => {
      [lookup.name, lookup.title, lookup.description].forEach((text) =>
        expect(text).not.toMatch(banned)
      );
    });
  });

  it('allows optionalFields only on instagram audio and tiktok music, as dataSchema keys', () => {
    const withOptional = Object.entries(lookups).flatMap(([identifier, list]) =>
      list
        .filter((lookup) => lookup.optionalFields)
        .map((lookup) => `${identifier}.${lookup.methodName}`)
    );

    expect(withOptional.sort()).toEqual([
      'instagram.audioSearch',
      'tiktok-business.musicSearch',
    ]);

    all.forEach((lookup) =>
      (lookup.optionalFields || []).forEach((field) =>
        expect(lookup.dataSchema.map((item: any) => item.key)).toContain(field)
      )
    );
  });
});

// The automations list follows the same allow-list as the add-channel screen.
describe('IntegrationManager.getAllAutomations', () => {
  const automationIdentifiers = () =>
    new IntegrationManager().getAllAutomations().map((p) => p.identifier);

  it('lists every provider with actions when the allow-list is unset', async () => {
    const identifiers = await withEnv(
      { SHAREK_LISTED_PROVIDERS: undefined, HIDDEN_PROVIDERS: undefined },
      async () => automationIdentifiers()
    );

    expect(identifiers).toEqual(
      expect.arrayContaining(['facebook', 'instagram', 'instagram-standalone'])
    );
  });

  it('keeps only the allow-listed providers', async () => {
    const identifiers = await withEnv(
      { SHAREK_LISTED_PROVIDERS: 'facebook,x', HIDDEN_PROVIDERS: undefined },
      async () => automationIdentifiers()
    );

    expect(identifiers).toEqual(['facebook']);
  });
});
