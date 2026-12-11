import { act } from 'react';
import { createRoot } from 'react-dom/client';

// The Instagram settings' audio search. 044 T071 F-2: under 16px, iOS Safari
// zooms the page when a field takes the focus and leaves it zoomed, so the
// composer read too wide on an iPhone.
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback ?? key,
}));
jest.mock('@gitroom/frontend/components/launches/helpers/use.values', () => ({
  useSettings: () => ({ getValues: () => mockSettings }),
}));
// what the post already holds for the audio field; nothing unless a case fills it
let mockSettings: Record<string, unknown> = {};
// what the audio search answers; empty unless a case fills it
let mockResults: unknown[] = [];
jest.mock(
  '@gitroom/frontend/components/launches/helpers/use.custom.provider.function',
  () => ({
    useCustomProviderFunction: () => ({ get: async () => mockResults }),
  })
);

import { InstagramAudioSelector } from '@gitroom/frontend/components/new-launch/providers/instagram/instagram.audio';

const mounted: Array<{ unmount: () => void }> = [];

const onChange = jest.fn();

const render = async (disabled?: boolean) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(
      <InstagramAudioSelector
        name="audio"
        label="Audio"
        disabled={disabled}
        onChange={onChange}
      />
    );
  });
  return host;
};

const buttonByText = (host: HTMLElement, text: string) =>
  Array.from(host.querySelectorAll('button')).find((button) =>
    (button.textContent || '').includes(text)
  )!;

const click = async (button: HTMLElement) => {
  await act(async () => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

afterEach(() => {
  act(() => {
    mounted.splice(0).forEach((root) => root.unmount());
  });
  document.body.innerHTML = '';
  mockResults = [];
  mockSettings = {};
  onChange.mockClear();
});

describe('the audio search under a finger', () => {
  it('types at 16px on a touch screen, 14px with a mouse', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    mounted.push(root);
    await act(async () => {
      root.render(
        <InstagramAudioSelector
          name="audio"
          label="Audio"
          onChange={jest.fn()}
        />
      );
    });
    const add = Array.from(host.querySelectorAll('button')).find(
      (button) => button.textContent === 'Add audio'
    );
    await act(async () => {
      add!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const search = host.querySelector(
      'input[placeholder="Search audio (empty shows trending)"]'
    );

    expect(search).toBeTruthy();
    expect(search!.className.split(' ')).toEqual(
      expect.arrayContaining(['text-[14px]', 'coarse:text-[16px]'])
    );
  });
});

// FR-026: the shared Button's sizes, with no height, sides or text size of
// their own (contracts/inventory.md §A).
describe('the audio buttons', () => {
  const MEDIUM_SECONDARY = [
    'bg-quiet',
    'border-line',
    'h-[40px]',
    'px-[16px]',
    'text-[14px]',
  ];
  const SMALL_SECONDARY = [
    'bg-quiet',
    'border-line',
    'h-[32px]',
    'px-[12px]',
    'text-[13px]',
  ];

  afterEach(() => {
    jest.useRealTimers();
    delete (globalThis as { Audio?: unknown }).Audio;
  });

  it('draws Add audio and Cancel as the medium secondary button', async () => {
    const host = await render();
    const add = buttonByText(host, 'Add audio');

    expect(add.className.split(' ')).toEqual(
      expect.arrayContaining(MEDIUM_SECONDARY)
    );
    expect(add.className.split(' ')).not.toContain('!h-[42px]');
    expect(add.className.split(' ')).not.toContain('!px-[16px]');
    await click(add);
    const cancel = buttonByText(host, 'Cancel');

    expect(cancel.className.split(' ')).toEqual(
      expect.arrayContaining(MEDIUM_SECONDARY)
    );
    expect(cancel.className.split(' ')).not.toContain('!h-[42px]');
    expect(cancel.className.split(' ')).not.toContain('!px-[16px]');
  });

  it('draws the Add audio that needs Facebook Login as the same button, disabled', async () => {
    const add = buttonByText(await render(true), 'Add audio');

    expect(add.disabled).toBe(true);
    expect(add.className.split(' ')).toEqual(
      expect.arrayContaining(MEDIUM_SECONDARY)
    );
    expect(add.className.split(' ')).not.toContain('!h-[42px]');
    expect(add.className.split(' ')).not.toContain('!px-[16px]');
  });

  it('draws Play as the small secondary button, and Stop with the brand fill while it plays', async () => {
    jest.useFakeTimers();
    mockResults = [
      {
        id: 'a1',
        title: 'Song',
        artist: 'Band',
        image: '',
        duration: 30000,
        previewUrl: 'https://audio.test/a1.mp3',
      },
    ];
    const player = { play: jest.fn(() => Promise.resolve()), pause: jest.fn() };
    (globalThis as { Audio?: unknown }).Audio = jest.fn(() => player);
    const host = await render();
    await click(buttonByText(host, 'Add audio'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(500);
    });
    const play = buttonByText(host, 'Play');

    expect(play.className.split(' ')).toEqual(
      expect.arrayContaining(SMALL_SECONDARY)
    );
    expect(play.className.split(' ')).not.toContain('px-3');
    expect(play.className.split(' ')).not.toContain('text-xs');
    expect(play.className.split(' ')).not.toContain('!bg-sixth');
    expect(play.className.split(' ')).not.toContain('!bg-brand');
    await click(play);
    const stop = buttonByText(host, 'Stop');

    expect(player.play).toHaveBeenCalledTimes(1);
    expect(stop.className.split(' ')).toEqual(
      expect.arrayContaining([...SMALL_SECONDARY, '!bg-brand', '!text-white'])
    );
  });
});

const TRACK = {
  id: 'a1',
  title: 'Song',
  artist: 'Band',
  image: '',
  duration: 30000,
  previewUrl: 'https://audio.test/a1.mp3',
};

describe('the preview of the chosen track', () => {
  afterEach(() => {
    jest.useRealTimers();
    delete (globalThis as { Audio?: unknown }).Audio;
  });

  const withChosenTrack = async () => {
    mockSettings = { audio: { id: 'a1', title: 'Song', artist: 'Band' } };
    return render();
  };

  it('plays the chosen track from its own button, and stops it', async () => {
    const player = { play: jest.fn(() => Promise.resolve()), pause: jest.fn() };
    (globalThis as { Audio?: unknown }).Audio = jest.fn(() => player);
    mockResults = [TRACK];
    const host = await withChosenTrack();

    await click(host.querySelector('button[aria-label="Play"]')!);

    expect(
      (globalThis as { Audio: jest.Mock }).Audio
    ).toHaveBeenCalledWith(TRACK.previewUrl);
    expect(player.play).toHaveBeenCalledTimes(1);
    await click(host.querySelector('button[aria-label="Stop"]')!);
    expect(player.pause).toHaveBeenCalledTimes(1);
    expect(host.querySelector('button[aria-label="Play"]')).toBeTruthy();
  });

  // the lookup can take a while, and Remove and the picker work meanwhile
  it('plays nothing when the track is removed before its preview is found', async () => {
    const player = { play: jest.fn(() => Promise.resolve()), pause: jest.fn() };
    (globalThis as { Audio?: unknown }).Audio = jest.fn(() => player);
    let found!: (results: unknown[]) => void;
    mockResults = new Promise((resolve) => {
      found = resolve;
    }) as never;
    const host = await withChosenTrack();

    await click(host.querySelector('button[aria-label="Play"]')!);
    await click(host.querySelector('button[aria-label="Remove"]')!);
    await act(async () => found([TRACK]));

    expect(player.play).not.toHaveBeenCalled();
  });

  it('says so when the track has no preview', async () => {
    mockResults = [];
    const host = await withChosenTrack();

    await click(host.querySelector('button[aria-label="Play"]')!);

    expect(host.textContent).toContain('Preview unavailable');
  });

  it('keeps the play button 44px tall on a touch screen', async () => {
    const host = await withChosenTrack();

    expect(
      host.querySelector('button[aria-label="Play"]')!.className.split(' ')
    ).toEqual(expect.arrayContaining(['coarse:min-h-[44px]']));
  });
});

describe('a row of the track list', () => {
  const open = async () => {
    jest.useFakeTimers();
    mockResults = [TRACK];
    (globalThis as { Audio?: unknown }).Audio = jest.fn(() => ({
      play: jest.fn(() => Promise.resolve()),
      pause: jest.fn(),
    }));
    const host = await render();
    await click(buttonByText(host, 'Add audio'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(500);
    });
    return host;
  };

  afterEach(() => {
    jest.useRealTimers();
    delete (globalThis as { Audio?: unknown }).Audio;
  });

  it('picks the track on a tap, with the play button beside it, never inside it', async () => {
    const host = await open();
    const pick = buttonByText(host, 'Song');

    expect(pick.querySelector('button')).toBeNull();
    expect(pick.textContent).not.toContain('Play');
    await click(pick);

    expect(onChange).toHaveBeenCalledWith({
      target: expect.objectContaining({
        name: 'audio',
        value: expect.objectContaining({ id: 'a1' }),
      }),
    });
  });

  it('plays the preview without picking the track', async () => {
    const host = await open();

    await click(buttonByText(host, 'Play'));

    expect(onChange).not.toHaveBeenCalled();
  });

  it('draws the play button with an icon, never a glyph', async () => {
    const host = await open();
    const play = buttonByText(host, 'Play');

    expect(play.querySelector('svg')).toBeTruthy();
    expect(play.textContent).not.toMatch(/[▶⏹]/);
  });
});
