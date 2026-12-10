import { requestedScopes } from './automation.decorator';
import { FacebookProvider } from './social/facebook.provider';
import { InstagramProvider } from './social/instagram.provider';
import { InstagramStandaloneProvider } from './social/instagram.standalone.provider';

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

const scopeOf = async (provider: {
  generateAuthUrl: () => Promise<{ url: string }>;
}) =>
  decodeURIComponent(
    new URL((await provider.generateAuthUrl()).url).searchParams.get('scope')!
  ).split(',');

describe('permissions asked at connect with automations off', () => {
  const previous = process.env.AUTOMATIONS_VERIFY_TOKEN;

  beforeEach(() => {
    delete process.env.AUTOMATIONS_VERIFY_TOKEN;
    process.env.FRONTEND_URL = 'https://app.example.com';
  });

  afterAll(() => {
    if (previous === undefined) {
      delete process.env.AUTOMATIONS_VERIFY_TOKEN;
    } else {
      process.env.AUTOMATIONS_VERIFY_TOKEN = previous;
    }
  });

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
