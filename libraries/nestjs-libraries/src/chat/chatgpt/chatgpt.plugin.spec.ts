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
import { CHATGPT_TOOLSET } from './chatgpt.toolset';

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
  ...Object.values(CHATGPT_TOOLSET).map((row) => row.name),
  ...Object.values(new IntegrationManager().getAllLookups())
    .flat()
    .map((lookup) => lookup.name),
]);

const reviewCases = [
  ...openai.review.test_cases.positive,
  ...openai.review.test_cases.negative,
].filter((testCase) => testCase.tools_triggered);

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

  it('raises the version above 1.0.0', () => {
    const [major, minor, patch] = plugin.version.split('.').map(Number);

    expect(
      [major, minor, patch] > [1, 0, 0] || major > 1 || minor > 0 || patch > 0
    ).toBe(true);
  });
});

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

    it('has a one-line description in double quotes with no inner quote', () => {
      const match = read().match(/^description: "([^"\n]+)"$/m);

      expect(match).not.toBeNull();
      expect(match![1].trim()).not.toEqual('');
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
