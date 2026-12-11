// The Email Notifications card: its four rows read alike, a switch that could
// not be saved turns back and says so.
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

const mockToast = jest.fn();
const mockFetch = jest.fn();
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: mockToast }),
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => mockFetch,
}));
// One object for every render, as SWR hands back until the data changes.
const mockData = {
  sendSuccessEmails: true,
  sendFailureEmails: true,
  sendStreakEmails: true,
  sendInfoEmails: true,
};
jest.mock('swr', () => ({
  __esModule: true,
  default: () => ({ data: mockData, isLoading: false }),
}));

import EmailNotificationsComponent from '@gitroom/frontend/components/settings/email-notifications.component';

const mounted: Root[] = [];

const render = async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(<EmailNotificationsComponent />);
  });
  return host;
};

beforeEach(() => {
  mockToast.mockReset();
  mockFetch.mockReset();
});

afterEach(() => {
  act(() => {
    mounted.splice(0).forEach((root) => root.unmount());
  });
  document.body.innerHTML = '';
});

const switches = (host: HTMLElement) =>
  Array.from(host.querySelectorAll<HTMLElement>('[role="switch"]'));

const row = (host: HTMLElement, title: string) =>
  Array.from(host.querySelectorAll('.text-\\[14px\\]'))
    .find((node) => node.textContent === title)!
    .closest('.justify-between')!;

describe('the email notifications card', () => {
  it('draws the Channel Status row like the three above it', async () => {
    const host = await render();
    const rows = ['Success Emails', 'Channel Status Emails'].map((title) =>
      row(host, title)
    );

    expect(rows[1].className).toBe(rows[0].className);
    expect(rows[1].firstElementChild!.className).toBe(
      rows[0].firstElementChild!.className
    );
    const help = rows[1].querySelector('.text-\\[12px\\]')!;
    expect(help.className.split(/\s+/)).toContain('text-muted');
    expect(host.innerHTML).not.toContain('customColor');
  });

  it('says the setting was updated once the server took it', async () => {
    mockFetch.mockResolvedValue({ ok: true });
    const host = await render();
    await act(async () => switches(host)[3].click());

    expect(mockToast).toHaveBeenCalledWith('Settings updated', 'success');
    expect(switches(host)[3].getAttribute('aria-checked')).toBe('false');
  });

  it('turns back only the switch that was refused', async () => {
    let refuse!: (answer: { ok: boolean }) => void;
    mockFetch
      .mockReturnValueOnce(
        new Promise((resolve) => {
          refuse = resolve;
        })
      )
      .mockResolvedValue({ ok: true });
    const host = await render();
    await act(async () => switches(host)[0].click());
    await act(async () => switches(host)[3].click());
    await act(async () => refuse({ ok: false }));

    expect(switches(host)[0].getAttribute('aria-checked')).toBe('true');
    expect(switches(host)[3].getAttribute('aria-checked')).toBe('false');
  });

  it('turns the switch back and warns when the server refuses', async () => {
    mockFetch.mockResolvedValue({ ok: false });
    const host = await render();
    await act(async () => switches(host)[3].click());

    expect(mockToast).toHaveBeenCalledTimes(1);
    expect(mockToast).toHaveBeenCalledWith(
      'Could not update the settings',
      'warning'
    );
    expect(switches(host)[3].getAttribute('aria-checked')).toBe('true');
  });
});
