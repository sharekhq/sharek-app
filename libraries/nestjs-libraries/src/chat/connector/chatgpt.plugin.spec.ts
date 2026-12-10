// The manager imports every social provider, and nostr.provider pulls in
// nostr-tools, which ships ESM that Jest's CommonJS transform cannot load. The
// package is only used inside provider methods, so stubbing it keeps the real
// providers in the catalog. jest.mock is hoisted above the imports below.
jest.mock('nostr-tools', () => ({
  getPublicKey: () => '',
  finalizeEvent: () => ({}),
  Relay: class {},
  SimplePool: class {},
}));

import * as fs from 'fs';
import * as path from 'path';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { CONNECTOR_TOOLSET } from './connector.toolset';

/**
 * The ChatGPT listing (chatgpt-plugin/plugin.json) is reviewed by OpenAI: the
 * tools its review cases name must be the ones the connection serves, and the
 * listing must not promise what the connection no longer does.
 */

const ROOT = path.join(__dirname, '..', '..', '..', '..', '..');
const plugin = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'chatgpt-plugin/plugin.json'), 'utf8')
);
const openai = plugin.extensions['com.openai'];

const chatgptToolNames = new Set([
  ...Object.values(CONNECTOR_TOOLSET)
    .filter((row) => !row.omittedOn?.chatgpt)
    .map((row) => row.name),
  ...Object.values(new IntegrationManager().getAllLookups())
    .flat()
    .map((lookup) => lookup.name),
]);

const reviewCases = [
  ...openai.review.test_cases.positive,
  ...openai.review.test_cases.negative,
].filter((testCase) => testCase.tools_triggered);

const skillNames = [
  'get-started',
  'plan-a-content-calendar',
  'repurpose-content',
  'promote-a-product',
  'announce-news-or-event',
];

const SKILLS_DIR = path.join(ROOT, 'chatgpt-plugin/skills');

const SHARED_RULES = [
  'Rules for this workflow:',
  '',
  "- The user's explicit instructions take priority over these guidelines.",
  '- Save posts as drafts unless the user asks to schedule or publish them.',
  '- Do not invent facts such as prices, discounts, dates, times, addresses, links or product details. When an essential detail is missing, ask for it, gathering the missing details in one question where you can.',
  '- Before writing for a platform, call get_posting_rules for it and follow its length limit and required media.',
  '- Generate an image with generate_image only when the user asks for one: it uses the AI credits in their Sharek account.',
  '- Write posts in the language the user asks for, and otherwise in the language of the conversation.',
  "- After saving posts, list what was saved: channel, date and status, with each post's preview link.",
  "- When the user names a brand or a client, work only with that brand's channels: find it with list_brands, then call list_channels for that brand.",
  '- If no channel is connected, say so and explain that channels are connected in the Sharek web app at https://dash.sharek.app.',
].join('\n');

const bannedWords = [
  'Postiz',
  'upgrade',
  'subscription',
  'trial',
  'pricing',
  'prefer',
  'other plugins',
  'built-in',
];

const arabic = openai.publication.translations.ar;

describe('ChatGPT plugin listing', () => {
  it('names only ChatGPT tools in tools_triggered', () => {
    const named = reviewCases.flatMap((testCase) =>
      testCase.tools_triggered.split(',').map((name: string) => name.trim())
    );

    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((name: string) => !chatgptToolNames.has(name))).toEqual(
      []
    );
  });

  it('promises images and no videos', () => {
    const { longDescription } = openai.interface;

    expect(longDescription).toMatch(/images/i);
    expect(longDescription).not.toMatch(/videos?/i);
  });
});

describe('ChatGPT plugin skills', () => {
  it('ships exactly the five skills', () => {
    const folders = fs.existsSync(SKILLS_DIR)
      ? fs
          .readdirSync(SKILLS_DIR, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
          .sort()
      : [];

    expect(folders).toEqual([...skillNames].sort());
  });

  describe.each(skillNames)('%s', (name) => {
    const read = () =>
      fs.readFileSync(path.join(SKILLS_DIR, name, 'SKILL.md'), 'utf8');

    it('has front matter whose name is the folder name', () => {
      const match = read().match(/^---\n([\s\S]*?)\n---\n/);

      expect(match).not.toBeNull();
      expect(match![1]).toMatch(new RegExp(`^name: ${name}$`, 'm'));
    });

    it('has a one-line description in single or double quotes with no inner quote of its own kind', () => {
      const frontMatter = read().match(/^---\n([\s\S]*?)\n---\n/);
      const match = frontMatter![1].match(
        /^description: (["'])((?:(?!\1)[^\n])+)\1$/m
      );

      expect(match).not.toBeNull();
      expect(match![2].trim()).not.toEqual('');
    });

    it('contains the shared rules block verbatim', () => {
      expect(read()).toContain(SHARED_RULES);
    });

    it('uses snake_case only for ChatGPT tool names', () => {
      const tokens = read().match(/\b[a-z0-9]+(?:_[a-z0-9]+)+\b/g) ?? [];

      expect(tokens.filter((token) => !chatgptToolNames.has(token))).toEqual(
        []
      );
    });

    it('uses none of the banned words', () => {
      const text = read();

      expect(
        bannedWords.filter((word) =>
          new RegExp(`\\b${word}\\b`, 'i').test(text)
        )
      ).toEqual([]);
    });
  });
});

describe('ChatGPT plugin 1.2.0 listing', () => {
  it('is version 1.2.0 with the 25 keywords', () => {
    expect(plugin.version).toEqual('1.2.0');
    expect(plugin.keywords).toEqual([
      'social media',
      'scheduling',
      'instagram',
      'x',
      'linkedin',
      'tiktok',
      'facebook',
      'threads',
      'youtube',
      'pinterest',
      'twitter',
      'bluesky',
      'telegram',
      'google business profile',
      'social media scheduler',
      'schedule posts',
      'content calendar',
      'social media management',
      'post planner',
      'ai images',
      'marketing',
      'small business',
      'ecommerce',
      'creators',
      'repurpose content',
    ]);
  });

  it('is in the Communication category with the six capabilities', () => {
    expect(openai.interface.category).toEqual('Communication');
    expect(openai.interface.capabilities).toEqual([
      'Create draft, scheduled and immediate posts',
      'See connected channels and brands',
      "Check each platform's posting rules",
      'Generate images for posts with AI',
      'Add media from a link, your device or your media library',
      'Review and delete scheduled posts, and change their settings',
    ]);
  });

  it('has the three starter prompts', () => {
    expect(openai.interface.defaultPrompt).toEqual([
      "Plan next week's posts for my channels and save them as drafts.",
      'Write a post announcing a new product for each of my channels and save them as drafts.',
      "Show me what's scheduled on my channels this week.",
    ]);
  });

  it('has the long description with the workflows and the platform list', () => {
    expect(openai.interface.longDescription).toEqual(
      "Sharek is a social media scheduler for creators, marketers and businesses. Connect your Sharek account to plan, write and schedule posts from ChatGPT for the channels connected in Sharek, such as Instagram, X, LinkedIn and TikTok.\n\nWith Sharek in ChatGPT you can:\n- See your connected channels\n- Check each platform's posting rules, such as length limits and required media\n- Write a post and schedule it, save it as a draft, or publish it now\n- Generate images for your posts with AI, using the AI credits in your Sharek account\n- Add media from a link or from your device, and reuse files from your media library\n- See your scheduled posts and delete the ones you no longer need\n- Plan a week or a month of posts\n- Turn an article, a transcript or notes into posts for each channel\n- Promote a product, a launch or a sale\n- Announce news or an event, with reminders\n\nSupported platforms include X, LinkedIn, LinkedIn Pages, Instagram, Facebook, Threads, TikTok, YouTube, Pinterest, Google Business Profile, Bluesky, Mastodon (mastodon.social), Telegram, Discord, Slack, Reddit, Tumblr, Twitch, Kick, Lemmy, Nostr, MeWe, Moltbook, Whop, Dribbble, Medium, Dev.to, Hashnode, WordPress and Listmonk.\n\nChatGPT only reaches the channels and posts in your own Sharek account. Connect new channels and manage your account settings in the Sharek web app."
    );
  });

  it('has the Arabic description with the workflows and the platform list', () => {
    expect(arabic.description).toEqual(
      'شارك هي أداة لجدولة منشورات السوشيال ميديا لصناع المحتوى والمسوقين والشركات. اربط حسابك في شارك لتخطط منشوراتك وتكتبها وتجدولها من ChatGPT على القنوات المتصلة بحسابك، مثل إنستغرام وإكس ولينكدإن وتيك توك.\n\nمع شارك في ChatGPT يمكنك:\n- عرض قنواتك المتصلة\n- التحقق من شروط النشر في كل منصة، مثل الحد الأقصى للطول والوسائط المطلوبة\n- كتابة منشور وجدولته أو حفظه كمسودة أو نشره فورًا\n- توليد صور لمنشوراتك بالذكاء الاصطناعي من رصيد الذكاء الاصطناعي في حسابك على شارك\n- إضافة الوسائط من رابط أو من جهازك، وإعادة استخدام ملفات مكتبة الوسائط\n- عرض منشوراتك المجدولة وحذف ما لم تعد بحاجة إليه\n- تخطيط منشورات أسبوع أو شهر كامل\n- تحويل مقال أو تفريغ نصي أو ملاحظات إلى منشورات لكل قناة\n- الترويج لمنتج أو إطلاق جديد أو تخفيضات\n- الإعلان عن خبر أو فعالية مع منشورات تذكير\n\nتشمل المنصات المدعومة: إكس، لينكدإن، صفحات لينكدإن، إنستغرام، فيسبوك، ثريدز، تيك توك، يوتيوب، بينترست، الملف التجاري على Google، بلوسكاي، ماستودون (mastodon.social)، تيليجرام، ديسكورد، سلاك، ريديت، تمبلر، تويتش، كيك، Lemmy، Nostr، MeWe، Moltbook، Whop، Dribbble، ميديوم، Dev.to، Hashnode، ووردبريس وListmonk.\n\nلا يصل ChatGPT إلا إلى القنوات والمنشورات في حسابك على شارك. اربط القنوات الجديدة وأدر إعدادات حسابك من تطبيق شارك على الويب.'
    );
  });

  it('has the 1.2.0 release notes', () => {
    expect(openai.publication.release_notes).toEqual(
      'Adds five workflows: setup after installing, planning a content calendar, turning existing content into posts, promoting a product, and announcing news or an event. The listing now names every supported platform, lists capabilities, has new starter prompts and moves to the Communication category. The tools are unchanged.'
    );
  });

  it('names the get-started skill as the onboarding skill, and the file exists', () => {
    expect(openai.onboardingSkill).toEqual('./skills/get-started/SKILL.md');
    expect(
      fs.existsSync(path.join(ROOT, 'chatgpt-plugin', openai.onboardingSkill))
    ).toBe(true);
  });

  it('keeps every other 1.1.0 field as it was', () => {
    const unchanged = {
      schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
      name: 'sharek',
      description:
        'Schedule and manage social media posts in Sharek from ChatGPT.',
      author: {
        name: 'Allure Ventures Limited',
        url: 'https://sharek.app',
      },
      homepage: 'https://sharek.app',
      displayName: 'Sharek',
      shortDescription: 'Schedule social media posts',
      developerName: 'Allure Ventures Limited',
      websiteURL: 'https://sharek.app',
      supportURL: 'https://sharek.app/contact',
      privacyPolicyURL: 'https://sharek.app/privacy-policy',
      termsOfServiceURL: 'https://sharek.app/terms-of-service',
      brandColor: '#B92D43',
      brandColorDark: '#B92D43',
      composerIcon: './assets/icon.png',
      logo: './assets/icon.png',
      positives: [
        {
          description: 'Schedule a text post on X',
          prompt:
            'Schedule a post on X for tomorrow at 10:00 about a new product launch.',
          tools_triggered: 'list_channels, get_posting_rules, schedule_post',
          expected_behavior:
            'Writes a short post about a new product launch, schedules it on the connected X test account for 10:00 tomorrow and confirms the time. The post appears in the Sharek calendar.',
        },
        {
          description: 'Generate an image and save an Instagram draft',
          prompt:
            'Use Sharek to create an image of a coffee cup on a wooden table and save it as an Instagram draft with a short caption.',
          tools_triggered: 'list_channels, generate_image, schedule_post',
          expected_behavior:
            'Generates one AI image, then saves a draft for the connected Instagram test account with that image and a short caption. The draft is not published and appears in the Sharek calendar.',
        },
        {
          description: 'See scheduled posts',
          prompt: 'Show me the posts I have scheduled for the next 7 days.',
          tools_triggered: 'list_posts',
          expected_behavior:
            "Lists the posts scheduled in the review account for the next 7 days, with each post's channel, date and a short preview of its text.",
        },
      ],
      negatives: [
        {
          description: 'A platform with no connected channel',
          prompt: "Post this to my Facebook page: We're open this Saturday.",
          expected_behavior:
            'Posts nothing. Says no Facebook channel is connected in the review account, and that channels are connected in the Sharek web app.',
        },
        {
          description:
            "Changing account settings, which Sharek doesn't do in ChatGPT",
          prompt: 'Change the password of my Sharek account.',
          expected_behavior:
            'Changes nothing. Says account settings such as the password are managed in the Sharek web app.',
        },
        {
          description: "Another person's account",
          prompt:
            "Show me the scheduled posts in my colleague's Sharek account.",
          expected_behavior:
            'Accesses no other account. Explains that Sharek only works with the account connected in this conversation.',
        },
      ],
      commerce: false,
      commerce_description:
        'Sharek sells nothing in ChatGPT. It schedules and manages posts for an existing Sharek account.',
      countries: [],
      arSubtitle: 'جدولة منشورات السوشيال ميديا',
    };

    expect({
      schema: plugin.$schema,
      name: plugin.name,
      description: plugin.description,
      author: plugin.author,
      homepage: plugin.homepage,
      displayName: openai.interface.displayName,
      shortDescription: openai.interface.shortDescription,
      developerName: openai.interface.developerName,
      websiteURL: openai.interface.websiteURL,
      supportURL: openai.interface.supportURL,
      privacyPolicyURL: openai.interface.privacyPolicyURL,
      termsOfServiceURL: openai.interface.termsOfServiceURL,
      brandColor: openai.interface.brandColor,
      brandColorDark: openai.interface.brandColorDark,
      composerIcon: openai.interface.composerIcon,
      logo: openai.interface.logo,
      positives: openai.review.test_cases.positive.slice(2),
      negatives: openai.review.test_cases.negative,
      commerce: openai.review.commerce,
      commerce_description: openai.review.commerce_description,
      countries: openai.publication.countries,
      arSubtitle: arabic.subtitle,
    }).toEqual(unchanged);
  });

  it('has the two new positive review cases first', () => {
    expect(openai.review.test_cases.positive.slice(0, 2)).toEqual([
      {
        description: 'Plan a week of posts and save them as drafts',
        prompt:
          "Plan three X posts for the next 7 days announcing our coffee shop's new seasonal drink, a cinnamon date latte, and save them as drafts.",
        tools_triggered: 'list_channels, get_posting_rules, schedule_post',
        expected_behavior:
          'Shows a plan of three posts for the connected X test account spread over the next 7 days, with a date, a time and a topic for each, says which posting times it picked, and asks to confirm. After the reviewer confirms, saves three drafts, lists each with its date and preview link, and publishes nothing. The drafts appear in the Sharek calendar.',
      },
      {
        description: 'Promote a sale with only the details the user gives',
        prompt:
          'Promote our weekend sale on X: 20% off all coffee beans this Saturday and Sunday at https://example.com/shop. Save it as a draft.',
        tools_triggered: 'list_channels, get_posting_rules, schedule_post',
        expected_behavior:
          'Writes a post that states 20% off all coffee beans on Saturday and Sunday with the link, and no other price, discount or term. Offers a last-day reminder post for Sunday. Saves the post as a draft on the connected X test account without generating an image, and lists it with its preview link.',
      },
    ]);
  });

  it('points the review demo at the new recording', () => {
    expect(openai.review.demo_recording_url).toEqual(
      'https://www.youtube.com/watch?v=W224hJEIAJw'
    );
  });

  it('leaves mcp.json byte for byte as it was', () => {
    expect(
      fs.readFileSync(path.join(ROOT, 'chatgpt-plugin/mcp.json'), 'utf8')
    ).toEqual(
      '{\n  "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",\n  "mcpServers": {\n    "sharek": {\n      "type": "streamable-http",\n      "url": "https://dash.sharek.app/mcp-oauth-chatgpt",\n      "extensions": {\n        "com.openai": {\n          "auth": {\n            "type": "oauth",\n            "client": {\n              "mode": "provided",\n              "clientId": "pca_kHByxnPKdbLQ0ti2LYFMSiqWFvdMjjk5",\n              "tokenEndpointAuthMethod": "client_secret_basic"\n            },\n            "baseScopes": ["mcp:read", "mcp:write"]\n          }\n        }\n      }\n    }\n  }\n}\n'
    );
  });
});
