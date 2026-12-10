import { readFileSync } from 'fs';
import { join } from 'path';
import { act, FC, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

// The seven previews that render their text as HTML, through the real
// sanitizer: jest.config.ts loads isomorphic-dompurify's Node build, on jsdom.
// Each preview reads its post and channel from the real IntegrationContext.

// Scenery: the previews read only which editor tab is open.
jest.mock('@gitroom/frontend/components/new-launch/store', () => ({
  useLaunchStore: (select: (state: any) => any) =>
    select({ current: 'global' }),
}));
// Scenery: the English fallbacks stand in for the locale files.
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback ?? key,
}));
// Facebook's preview reads its background preset, YouTube's its title and
// privacy status, from the post settings form.
jest.mock('react-hook-form', () => ({
  useFormContext: () => null,
  useWatch: ({ name }: { name: string | string[] }) =>
    Array.isArray(name) ? [] : undefined,
}));
jest.mock('@gitroom/frontend/components/launches/helpers/use.values', () => ({
  useSettings: () => ({ control: undefined }),
}));

import dayjs from 'dayjs';
import { IntegrationContext } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { GeneralPreviewComponent } from '@gitroom/frontend/components/launches/general.preview.component';
import { FacebookPreview } from '@gitroom/frontend/components/new-launch/providers/facebook/facebook.preview';
import { InstagramPreview } from '@gitroom/frontend/components/new-launch/providers/instagram/instagram.preview';
import { LinkedinPreview } from '@gitroom/frontend/components/new-launch/providers/linkedin/linkedin.preview';
import { PinterestPreview } from '@gitroom/frontend/components/new-launch/providers/pinterest/pinterest.preview';
import { TiktokPreview } from '@gitroom/frontend/components/new-launch/providers/tiktok/tiktok.preview';
import { YoutubePreview } from '@gitroom/frontend/components/new-launch/providers/youtube/youtube.preview';

const mounted: Array<{ unmount: () => void }> = [];

const render = async (element: ReactNode) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(element);
  });
  return host;
};

afterEach(() => {
  act(() => {
    mounted.splice(0).forEach((root) => root.unmount());
  });
  document.body.innerHTML = '';
});

const channel = {
  id: 'int-1',
  name: 'Sharek Café',
  display: 'sharek.cafe',
  identifier: 'instagram',
  picture: 'https://media.sharek.app/int-1.png',
};

const showPreview = (
  Preview: FC<{ maximumCharacters?: number }>,
  content: string,
  over: { name?: string; maximumCharacters?: number } = {}
) =>
  render(
    <IntegrationContext.Provider
      value={{
        date: dayjs(),
        allIntegrations: [],
        integration: { ...channel, name: over.name ?? channel.name } as any,
        value: [{ id: 'v1', content, image: [] }],
      }}
    >
      <Preview maximumCharacters={over.maximumCharacters} />
    </IntegrationContext.Provider>
  );

const hostile = 'onerror="document.title=1"';

// A preview shows the post's text the way the network will print it, so markup
// typed into it, or arriving through the API or an RSS feed, stays text.
describe.each([
  ['the global preview', GeneralPreviewComponent],
  ['Facebook', FacebookPreview],
  ['Instagram', InstagramPreview],
  ['LinkedIn', LinkedinPreview],
  ['Pinterest', PinterestPreview],
  ['TikTok', TiktokPreview],
  ['YouTube', YoutubePreview],
] as Array<[string, FC<{ maximumCharacters?: number }>]>)(
  '%s',
  (_name, Preview) => {
    it('does not turn markup typed as text into elements', async () => {
      const host = await showPreview(
        Preview,
        `<p>Hi &lt;img src=x ${hostile}&gt; there</p>`
      );

      expect(host.querySelector('[onerror]')).toBeNull();
      expect(host.querySelector('img[src="x"]')).toBeNull();
    });

    it('does not run markup in content stored without paragraphs', async () => {
      const host = await showPreview(Preview, `<img src=x ${hostile}>`);

      expect(host.querySelector('[onerror]')).toBeNull();
    });

    // The app's tooltip renders data-tooltip-html as HTML on hover.
    it('does not let the text bring its own tooltip markup', async () => {
      const host = await showPreview(
        Preview,
        `<span data-tooltip-id="tooltip" data-tooltip-html="<img src=x ${hostile}>">hover</span>`
      );

      expect(host.querySelector('[data-tooltip-html]')).toBeNull();
    });

    it('keeps its own mention and cropped-text markup', async () => {
      const host = await showPreview(
        Preview,
        '<p>Hello <span data-mention-id="u1" data-mention-label="Sara">@Sara</span> and the rest of the post, past the limit</p>',
        { maximumCharacters: 25 }
      );

      const mention = Array.from(host.querySelectorAll('span.font-bold')).find(
        (span) => span.textContent === '@Sara'
      );
      expect(mention?.getAttribute('style')).toBe('color: var(--brand-text)');
      expect(
        host.querySelector('mark[data-tooltip-id="tooltip"]')
      ).not.toBeNull();
    });
  }
);

describe('Instagram', () => {
  it("shows the channel's name as text", async () => {
    const host = await showPreview(InstagramPreview, '<p>Hi</p>', {
      name: `<img src=x ${hostile}>`,
    });

    expect(host.querySelector('[onerror]')).toBeNull();
  });

  it('keeps the caption in its own reading direction', async () => {
    const host = await showPreview(InstagramPreview, '<p>صباح الخير</p>');

    expect(host.querySelector('span[dir="auto"]')?.textContent).toBe(
      'صباح الخير'
    );
  });
});

// Reddit's own preview is in its file but nothing shows it, so it can't be
// rendered here: its source says that the post is cleaned first.
describe('Reddit', () => {
  it('cleans the post before its preview renders it as HTML', () => {
    const source = readFileSync(
      join(__dirname, 'reddit/reddit.provider.tsx'),
      'utf8'
    );
    const rendered = source.match(/__html: .*/g);

    expect(rendered).toHaveLength(2);
    rendered?.forEach((html) =>
      expect(html).toContain('__html: sanitizePostContent(')
    );
  });
});
