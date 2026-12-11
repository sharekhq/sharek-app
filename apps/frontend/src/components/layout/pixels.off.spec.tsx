import { act } from 'react';
import { createRoot } from 'react-dom/client';

// The advertising pixels stay off until an id is set: with none, the X and
// LinkedIn components put no script on the page and write no cookie, even for
// a visitor who arrives from an ad (?twclid=, ?li_fat_id=).
const mockSetCookie = jest.fn();
jest.mock('react-use-cookie', () => ({
  __esModule: true,
  default: () => [''],
  getCookie: () => '{}',
  setCookie: (...args: unknown[]) => mockSetCookie(...args),
}));
jest.mock('next/script', () => ({
  __esModule: true,
  default: ({ id }: { id: string }) => <script data-script={id} />,
}));

let mockVariables: Record<string, string | undefined> = {};
jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => mockVariables,
}));

import { XPixelComponent } from '@gitroom/frontend/components/layout/x.pixel.component';
import { LinkedInPixelComponent } from '@gitroom/frontend/components/layout/linkedin.pixel.component';

const render = async (element: React.ReactElement) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(element);
  });
  const html = host.innerHTML;
  await act(async () => root.unmount());
  return html;
};

beforeEach(() => {
  mockSetCookie.mockClear();
  mockVariables = {};
  window.history.replaceState({}, '', '/?twclid=abc123&li_fat_id=def456');
});

afterEach(() => {
  window.history.replaceState({}, '', '/');
  document.body.innerHTML = '';
});

describe.each([
  ['X', XPixelComponent, 'xPixel', 'x-pixel'],
  ['LinkedIn', LinkedInPixelComponent, 'linkedinPixel', 'linkedin-pixel'],
] as const)('the %s pixel', (_name, Component, variable, scriptId) => {
  it('renders nothing and sets no cookie without an id', async () => {
    expect(await render(<Component />)).toBe('');
    expect(mockSetCookie).not.toHaveBeenCalled();
  });

  it('loads its script and keeps the ad click once an id is set', async () => {
    mockVariables = { [variable]: '12345' };

    expect(await render(<Component />)).toContain(`data-script="${scriptId}"`);
    // the ad click in the url is kept, so the cases above prove the id is what gates it
    expect(mockSetCookie).toHaveBeenCalled();
  });
});
