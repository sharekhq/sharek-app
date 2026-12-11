import { act } from 'react';
import { createRoot } from 'react-dom/client';

// Telegram's connect steps: Sharek's tokens instead of upstream's purple and
// raw greys, real buttons at 44px on a touch screen, Telegram's blue kept on
// its own button.
const mockCopy = jest.fn();
jest.mock('copy-to-clipboard', () => ({
  __esModule: true,
  default: (text: string) => mockCopy(text),
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback?: string) => fallback ?? key,
}));
jest.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: jest.fn() }),
}));
jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ telegramBotName: 'SharekBot' }),
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => async () => ({ json: async () => ({}) }),
}));
jest.mock('@gitroom/helpers/utils/timer', () => ({
  timer: () => new Promise(() => undefined),
}));
jest.mock('swr', () => ({
  __esModule: true,
  default: () => ({
    isLoading: false,
    data: {
      username: 'SharekBot',
      channel: { url: 'https://t.me/c', qrCode: 'data:image/png;base64,AA' },
      group: { url: 'https://t.me/g', qrCode: 'data:image/png;base64,BB' },
    },
  }),
}));

import { TelegramProvider } from '@gitroom/frontend/components/launches/web3/providers/telegram.provider';

const mounted: Array<{ unmount: () => void }> = [];

const render = async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(
      <TelegramProvider onComplete={jest.fn()} nonce="word42||state" />
    );
  });
  return host;
};

const buttonByText = (host: HTMLElement, text: string) =>
  Array.from(host.querySelectorAll('button')).find((button) =>
    (button.textContent || '').includes(text)
  )!;

const click = async (el: HTMLElement) => {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

afterEach(() => {
  act(() => {
    mounted.splice(0).forEach((root) => root.unmount());
  });
  document.body.innerHTML = '';
  mockCopy.mockClear();
});

describe('the first step', () => {
  it('draws the active tab in the brand colour, not upstream purple', async () => {
    const host = await render();
    const html = host.innerHTML;

    expect(html).not.toContain('#612BD3');
    expect(buttonByText(host, 'Channel').className).toContain('border-brand');
  });

  it('draws the dividers and the greys with tokens', async () => {
    const html = (await render()).innerHTML;

    expect(html).not.toMatch(/bg-textColor|opacity-(30|60|70)/);
  });

  // in Arabic a bare "@SharekBot" draws its @ at the other end, and the steps
  // tell people to add exactly the name they read
  it('keeps the bot name and the arrow in their own direction in Arabic', async () => {
    const host = await render();
    const name = Array.from(host.querySelectorAll('bdi')).find(
      (bdi) => bdi.textContent === '@SharekBot'
    );
    const arrow = Array.from(host.querySelectorAll('span')).find(
      (span) => span.textContent === '→'
    );

    expect(name?.getAttribute('dir')).toBe('ltr');
    expect(arrow?.className).toContain('rtl:rotate-180');
  });

  it('opens Telegram from a real button that keeps Telegram blue', async () => {
    const host = await render();
    const open = buttonByText(host, 'Open in Telegram');

    expect(open.className).toContain('bg-[#2EA6DD]');
    expect(open.className).toContain('coarse:min-h-[44px]');
  });

  it('gives the tabs a 44px target on a touch screen', async () => {
    const host = await render();

    expect(buttonByText(host, 'Group').className).toContain(
      'coarse:min-h-[44px]'
    );
  });
});

describe('the second step', () => {
  const next = async () => {
    const host = await render();
    await click(buttonByText(host, 'I added the bot'));
    return host;
  };

  it('shows the word to send', async () => {
    const host = await next();

    expect(
      (host.querySelector('input[readonly]') as HTMLInputElement).value
    ).toBe('/connect word42');
  });

  it('copies from the Copy button, and nowhere else on the step', async () => {
    const host = await next();

    await click(host.querySelector('input[readonly]') as HTMLElement);
    expect(mockCopy).not.toHaveBeenCalled();
    await click(buttonByText(host, 'Copy'));
    expect(mockCopy).toHaveBeenCalledWith('/connect word42');
  });

  it('goes back from a real button', async () => {
    const host = await next();
    await click(buttonByText(host, 'Back'));

    expect(buttonByText(host, 'Channel')).toBeTruthy();
  });
});
