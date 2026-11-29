import { act } from 'react';
import { createRoot } from 'react-dom/client';

const mockT = jest.fn((_key: string, fallback: string) => fallback);

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => mockT,
}));
jest.mock('@gitroom/react/translation/get.translation.service.backend', () => ({
  getT: async () => (_key: string, fallback: string) => `t:${fallback}`,
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => jest.fn(),
}));
jest.mock('swr', () => ({
  __esModule: true,
  default: () => ({
    data: { identifier: 'x', name: 'X', redirectTo: 'https://client.test' },
    error: undefined,
    isLoading: false,
    mutate: jest.fn(),
  }),
}));
jest.mock('@gitroom/frontend/components/ui/platform.icon.component', () => ({
  PlatformIcon: () => null,
}));
jest.mock('@gitroom/frontend/components/ui/logo-text.component', () => ({
  LogoTextComponent: () => null,
}));

import { ConnectLink } from '@gitroom/frontend/components/launches/connect.link';
import ConnectLinkLayout, {
  generateMetadata,
} from '../../app/(app)/integrations/connect/layout';

// The page is public and signed out, so it is themed by tokens alone: a hex
// colour, a stock palette class or a physical direction breaks one theme or
// the right-to-left layout.
const PHYSICAL_DIRECTION =
  /(^|\s)-?(left|right|ml|mr|pl|pr|border-l|border-r|rounded-l|rounded-r|text-left|text-right)(-|\s|$)/;

const classesOf = (html: string) =>
  Array.from(html.matchAll(/class="([^"]*)"/g)).flatMap((m) =>
    m[1].split(/\s+/).filter(Boolean)
  );

const renderHtml = (node: React.ReactNode) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  const html = host.innerHTML;
  act(() => root.unmount());
  return html;
};

describe('connect link page', () => {
  it('themes the page with design tokens, not hex colours', async () => {
    const html =
      renderHtml(<ConnectLink token="abc" />) +
      renderHtml(await ConnectLinkLayout({ children: null }));

    expect(html).not.toMatch(/#[0-9A-Fa-f]{6}/);
    // white reads only on the brand fill, as Sharek's primary Button
    expect(classesOf(html).filter((c) => c === 'text-black')).toEqual([]);
    expect(
      [...html.matchAll(/class="([^"]*)"/g)]
        .map((m) => m[1].split(/\s+/))
        .filter((c) => c.includes('text-white') && !c.includes('bg-brand'))
    ).toEqual([]);
    expect(
      classesOf(html).filter((c) => /-(red|green|gray)-\d/.test(c))
    ).toEqual([]);
  });

  it("draws the call to action as Sharek's primary button", () => {
    const button = [
      ...renderHtml(<ConnectLink token="abc" />).matchAll(
        /<button[^>]*class="([^"]*)"/g
      ),
    ]
      .map((m) => m[1].split(/\s+/))
      .find((c) => c.includes('bg-brand'))!;

    expect(button).toEqual(
      expect.arrayContaining([
        'text-white',
        'focus-visible:ring-offset-2',
        'focus-visible:ring-offset-surface',
      ])
    );
  });

  it('places everything with logical directions', () => {
    const classes = classesOf(renderHtml(<ConnectLink token="abc" />));

    expect(classes.filter((c) => PHYSICAL_DIRECTION.test(c))).toEqual([]);
  });

  it('takes the tab title from a key', async () => {
    const { title } = await generateMetadata();

    expect(title).toBe('t:Connect Channel');
  });

  it('shows Sharek, not Postiz, with the keyed texts', () => {
    const html = renderHtml(<ConnectLink token="abc" />);

    expect(html).not.toMatch(/postiz/i);
    expect(html).toContain('Sharek wants to connect to your');
    expect(mockT).toHaveBeenCalledWith(
      'connect_link_title',
      expect.any(String),
      expect.anything()
    );
  });
});
