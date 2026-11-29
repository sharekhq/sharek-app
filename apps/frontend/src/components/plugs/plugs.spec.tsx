import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

const mockShow = jest.fn();
const mockPush = jest.fn();
// What /integrations/list and /integrations/plug/list answer; each case sets it.
let mockIntegrations: Array<Record<string, unknown>> = [];
let mockPlugs: { plugs: Array<{ identifier: string; plugs: unknown[] }> } = {
  plugs: [],
};

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string) => key,
}));
jest.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: mockShow }),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => async () => ({ json: async () => ({}) }),
}));
jest.mock('swr', () => ({
  __esModule: true,
  default: (key: string) =>
    key === '/integrations/plug/list'
      ? { data: mockPlugs, isLoading: false }
      : { data: mockIntegrations, isLoading: false },
}));
// The cards are plug.tsx's (plug.spec.tsx); here a marker says which channel's
// plugs they were handed.
jest.mock('@gitroom/frontend/components/plugs/plug', () => {
  const { usePlugs } = jest.requireActual(
    '@gitroom/frontend/components/plugs/plugs.context'
  );
  return {
    Plug: () => <div data-plug-for={usePlugs()?.providerId} />,
  };
});
jest.mock('@gitroom/react/helpers/image.with.fallback', () => ({
  __esModule: true,
  default: ({ src, alt, className }: Record<string, string>) => (
    <img src={src} alt={alt} className={className} data-avatar="" />
  ),
}));
jest.mock('@gitroom/react/helpers/safe.image', () => ({
  __esModule: true,
  default: ({ src, alt, className }: Record<string, string>) => (
    <img src={src} alt={alt} className={className} />
  ),
}));
jest.mock('@gitroom/frontend/components/layout/loading', () => ({
  LoadingComponent: () => null,
}));

import { Plugs } from '@gitroom/frontend/components/plugs/plugs';

const channel = (id: string, identifier: string, extra: object = {}) => ({
  id,
  identifier,
  name: `Channel ${id}`,
  picture: '',
  type: 'social',
  disabled: false,
  ...extra,
});

const mounted: Root[] = [];

const plugs = async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(<Plugs />);
  });
  return host;
};

// A chip is the element around a channel's name: read it off the name, so the
// helper does not depend on the element a chip is drawn as.
// Found by its name, not its whole text: a channel that needs reconnecting
// carries a "!" badge inside its chip.
const names = (host: HTMLElement) =>
  Array.from(host.querySelectorAll('*')).filter(
    (el) =>
      el.children.length === 0 && /^Channel \w+$/.test(el.textContent ?? '')
  );
const chips = (host: HTMLElement) =>
  names(host).map((name) => name.parentElement as HTMLElement);
const chip = (host: HTMLElement, id: string) =>
  names(host).find((name) => name.textContent === `Channel ${id}`)!
    .parentElement as HTMLElement;
const cardsFor = (host: HTMLElement) =>
  host.querySelector('[data-plug-for]')?.getAttribute('data-plug-for');

// Channels sort by type, then disabled, then identifier (plugs.tsx), so with one
// type 'bluesky' (b) comes before 'x' (a), and b is the channel Plugs opens on.
beforeEach(() => {
  mockIntegrations = [
    channel('a', 'x'),
    channel('b', 'bluesky'),
    channel('c', 'youtube'),
  ];
  mockPlugs = {
    plugs: [
      { identifier: 'x', plugs: [] },
      { identifier: 'bluesky', plugs: [] },
    ],
  };
  mockShow.mockClear();
  mockPush.mockClear();
});

afterEach(() => {
  act(() => {
    mounted.splice(0).forEach((root) => root.unmount());
  });
  document.body.innerHTML = '';
});

describe('the Plugs tab', () => {
  it('names itself, and lists only the channels that have plugs, as one wrapping row', async () => {
    const host = await plugs();

    expect(host.querySelector('h3')?.textContent).toBe('plugs');
    expect(chips(host).map((one) => one.textContent)).toEqual([
      'Channel b',
      'Channel a',
    ]);
    expect(chips(host)[0].parentElement!.className).toContain('flex flex-wrap');
  });

  // A panel heading is 20px semibold, on Settings as on every other page (FR-035).
  it('heads the tab at 20px semibold', async () => {
    const heading = (await plugs()).querySelector('h3')!;

    expect(heading.className.split(/\s+/)).toEqual(
      expect.arrayContaining(['text-[20px]', 'font-[600]'])
    );
  });

  it('opens on the first channel and hands its plugs to the cards', async () => {
    expect(cardsFor(await plugs())).toBe('b');
  });

  it('switches the cards to the channel picked', async () => {
    const host = await plugs();

    await act(async () => {
      chip(host, 'a').click();
    });

    expect(cardsFor(host)).toBe('a');
  });

  it('keeps the cards on the open channel when the one picked needs reconnecting, and says so in the interface language', async () => {
    mockIntegrations = [
      channel('a', 'x', { refreshNeeded: true }),
      channel('b', 'bluesky'),
    ];
    const host = await plugs();

    await act(async () => {
      chip(host, 'a').click();
    });

    expect(cardsFor(host)).toBe('b');
    expect(mockShow).toHaveBeenCalledWith(
      'please_refresh_the_integration_from_the_calendar',
      'warning'
    );
  });

  it("shows Sharek's empty state, which sends the user to connect a channel, when no channel has plugs", async () => {
    mockIntegrations = [channel('c', 'youtube')];
    const host = await plugs();

    expect(host.textContent).toContain('plugs_empty_title');
    expect(host.textContent).not.toContain(
      'there_are_not_plugs_matching_your_channels'
    );
    const action = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('connect_a_channel')
    )!;
    await act(async () => {
      action.click();
    });
    expect(mockPush).toHaveBeenCalledWith('/launches');
  });

  // Spec 059 FR-026: a text button's glyph is 16px, 6px from its word, the
  // shared Button's own gap with no override on its inner row (ui/empty.state,
  // so every EmptyState with an actionLabel).
  it("draws the empty state's plus glyph at 16px, 6px from Connect a channel", async () => {
    mockIntegrations = [channel('c', 'youtube')];
    const host = await plugs();

    const glyph = Array.from(host.querySelectorAll('button'))
      .find((button) => button.textContent?.includes('connect_a_channel'))!
      .querySelector('svg')!;
    const row = glyph.parentElement!.className.split(' ');

    expect(glyph.getAttribute('width')).toBe('16');
    expect(glyph.getAttribute('height')).toBe('16');
    expect(row).toContain('gap-[6px]');
    expect(row).not.toContain('gap-[8px]');
  });

  // The tab sits inside Settings: no channel drawer and no toggle that opens one.
  it('carries no channel drawer', async () => {
    const host = await plugs();

    expect(host.textContent).not.toContain('channels');
    expect(host.querySelector('[aria-expanded]')).toBeNull();
  });

  it('marks a channel that needs reconnecting in Sharek tokens', async () => {
    mockIntegrations = [
      channel('a', 'x', { refreshNeeded: true }),
      channel('b', 'bluesky'),
    ];
    const html = (await plugs()).innerHTML;

    expect(html).toContain('bg-error');
    expect(html).toContain(
      'bg-[color-mix(in_srgb,var(--color-primary)_60%,transparent)]'
    );
    expect(html).not.toMatch(/bg-red-\d|bg-primary\/\d/);
  });
});

describe('the channel chips', () => {
  it('are buttons a keyboard reaches, with a focus ring, that say which channel is open', async () => {
    const all = chips(await plugs());

    for (const one of all) {
      expect(one.tagName).toBe('BUTTON');
      expect(one.getAttribute('type')).toBe('button');
      expect(one.className).toContain('focus-visible:ring-2');
      expect(one.className).toContain('focus-visible:ring-brand');
    }
    expect(all.map((one) => one.getAttribute('aria-pressed'))).toEqual([
      'true',
      'false',
    ]);
  });

  // Selection is a fill and a border, never a ring: the focus ring is brand too,
  // so a ring for selection would hide focus on the selected chip.
  it('mark the open channel with the brand fill, border and text, and fade none of the others', async () => {
    const [open, other] = chips(await plugs());

    for (const token of ['bg-brandSoft', 'border-brand', 'text-brandText']) {
      expect(open.className).toContain(token);
      expect(other.className).not.toContain(token);
    }
    expect(other.className).toContain('border-line');
    expect(open.className).not.toMatch(/(^|\s)ring-/);
    expect(other.className).not.toMatch(/opacity-\d/);
  });
});

// YouTube's mark is never dimmed, rounded or covered (research R12): a disabled
// YouTube chip dims its avatar alone and the mark is the monochrome one. Other
// platforms dim the avatar and badge together, as before.
describe('the channel chips of a disabled channel', () => {
  const chipOf = async (identifier: string, disabled: boolean) => {
    mockIntegrations = [channel('d', identifier, { disabled })];
    mockPlugs = { plugs: [{ identifier, plugs: [] }] };
    return chip(await plugs(), 'd');
  };
  const dimmed = (el: Element) =>
    el.className.split(' ').includes('opacity-50');
  const marks = (one: HTMLElement) =>
    Array.from(one.querySelectorAll('img')).filter((img) =>
      /youtube(-white|-black)?\.svg$/.test(img.getAttribute('src') ?? '')
    );

  it('dims the avatar of a disabled YouTube channel, not a wrapper of the mark, and shows the monochrome mark', async () => {
    const one = await chipOf('youtube', true);
    const avatar = one.querySelector('[data-avatar]')!;

    expect(dimmed(avatar)).toBe(true);
    marks(one).forEach((mark) => {
      for (
        let el: Element | null = mark;
        el && el !== one;
        el = el.parentElement
      )
        expect(dimmed(el)).toBe(false);
    });
    expect(
      marks(one)
        .map((mark) => mark.getAttribute('src'))
        .sort()
    ).toEqual([
      '/icons/platforms/youtube-black.svg',
      '/icons/platforms/youtube-white.svg',
    ]);
  });

  it('shows the full-colour, undimmed mark of an enabled YouTube channel', async () => {
    const one = await chipOf('youtube', false);

    expect(marks(one).map((mark) => mark.getAttribute('src'))).toEqual([
      '/icons/platforms/youtube.svg',
    ]);
    expect(one.querySelector('[data-avatar]')!.className).not.toContain(
      'opacity-50'
    );
  });

  it('dims the avatar and badge of another platform together, as before', async () => {
    const one = await chipOf('bluesky', true);
    const badge = one.querySelector('img[src="/icons/platforms/bluesky.png"]')!;

    expect(dimmed(badge.parentElement!)).toBe(true);
    expect(
      badge.parentElement!.contains(one.querySelector('[data-avatar]'))
    ).toBe(true);
    expect(dimmed(badge)).toBe(false);
  });
});
