import { requestedScopes } from './automation.decorator';
import { FacebookProvider } from './social/facebook.provider';
import { InstagramProvider } from './social/instagram.provider';
import { InstagramStandaloneProvider } from './social/instagram.standalone.provider';
import { SocialProvider } from './social/social.integrations.interface';

// What Facebook and Instagram were asked for before upstream's automations
// arrived (the trunk at ff69a31be). A connect asks for more only when
// AUTOMATIONS_VERIFY_TOKEN is set, so with it unset the list must not move.
const oldScopes = {
  facebook: [
    'pages_show_list',
    'business_management',
    'pages_manage_posts',
    'pages_manage_engagement',
    'pages_read_engagement',
    'read_insights',
  ],
  instagram: [
    'instagram_basic',
    'pages_show_list',
    'pages_read_engagement',
    'business_management',
    'instagram_content_publish',
    'instagram_manage_comments',
    'instagram_manage_insights',
  ],
  instagramStandalone: [
    'instagram_business_basic',
    'instagram_business_content_publish',
    'instagram_business_manage_comments',
    'instagram_business_manage_insights',
  ],
};

const providers = [
  ['facebook', new FacebookProvider(), oldScopes.facebook],
  ['instagram', new InstagramProvider(), oldScopes.instagram],
  [
    'instagram-standalone',
    new InstagramStandaloneProvider(),
    oldScopes.instagramStandalone,
  ],
] as const;

const scopeOf = async (provider: SocialProvider, organizationId?: string) =>
  decodeURIComponent(
    new URL(
      (await provider.generateAuthUrl(undefined, organizationId)).url
    ).searchParams.get('scope')!
  ).split(',');

const names = [
  'AUTOMATIONS_VERIFY_TOKEN',
  'AUTOMATIONS_WEBHOOKS_ONLY',
  'SHAREK_AUTOMATIONS_ORGANIZATIONS',
] as const;
const previous = names.map((name) => [name, process.env[name]] as const);

beforeEach(() => {
  names.forEach((name) => delete process.env[name]);
  process.env.FRONTEND_URL = 'https://app.example.com';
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

describe('permissions asked at connect with automations off', () => {
  it.each(providers)(
    'asks %s for the same permissions as before',
    async (_name, provider, old) => {
      expect(provider.scopes).toEqual(old);
      expect(requestedScopes(provider)).toEqual(old);
      expect(await scopeOf(provider)).toEqual(old);
    }
  );

  it('adds the optional permissions only when automations are on', () => {
    process.env.AUTOMATIONS_VERIFY_TOKEN = 'token';

    expect(requestedScopes(new FacebookProvider())).toEqual([
      ...oldScopes.facebook,
      'pages_manage_metadata',
      'pages_messaging',
    ]);
  });
});

describe('permissions asked at connect with automations on for chosen organizations', () => {
  const chosen = '3f1c9a52-6f0b-4c57-9d0e-1f7a2b8c4d60';
  const other = 'c5e0b6f7-92d4-4a1b-8e63-d7f4a1c0b529';

  beforeEach(() => {
    process.env.AUTOMATIONS_VERIFY_TOKEN = 'token';
    process.env.SHAREK_AUTOMATIONS_ORGANIZATIONS = chosen;
  });

  it.each(providers)(
    'asks an organization that is not chosen for the same %s permissions as before',
    async (_name, provider, old) => {
      expect(await scopeOf(provider, other)).toEqual(old);
    }
  );

  it.each(providers)(
    'asks a chosen organization for the optional %s permissions too',
    async (_name, provider, old) => {
      expect(await scopeOf(provider, chosen)).toEqual([
        ...old,
        ...provider.optionalScopes,
      ]);
    }
  );

  it.each(providers)(
    'asks for the same %s permissions as before when no organization is given',
    async (_name, provider, old) => {
      expect(await scopeOf(provider)).toEqual(old);
    }
  );
});
