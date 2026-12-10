// The Teams tab in the dashboard's one look: a member's Remove is small red
// text with no fill, the tab's card has 12px corners and its heading is 20px
// semibold.
import { act, ReactElement } from 'react';
import { createRoot, Root } from 'react-dom/client';

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
const mockToast = jest.fn();
const mockFetch = jest.fn();
let mockRole = 'SUPERADMIN';
let mockConfirmed = false;
jest.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: mockToast }),
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => mockFetch,
}));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ openModal: jest.fn(), closeAll: jest.fn() }),
}));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => ({ role: mockRole }),
}));
jest.mock('@hookform/resolvers/class-validator', () => ({
  classValidatorResolver: () => undefined,
}));
jest.mock(
  '@gitroom/nestjs-libraries/dtos/settings/add.team.member.dto',
  () => ({ AddTeamMemberDto: class {} })
);
jest.mock('@gitroom/react/helpers/delete.dialog', () => ({
  deleteDialog: async () => mockConfirmed,
}));
// A super admin sees Remove on every member below their own level.
jest.mock('swr', () => ({
  __esModule: true,
  default: () => ({
    data: [
      { role: 'SUPERADMIN', user: { id: 'u-1', email: 'owner@example.com' } },
      { role: 'ADMIN', user: { id: 'u-2', email: 'sara.ali@example.com' } },
      { role: 'USER', user: { id: 'u-3', email: 'omar@example.com' } },
    ],
    mutate: jest.fn(),
  }),
}));

import {
  AddMember,
  TeamsComponent,
} from '@gitroom/frontend/components/settings/teams.component';

const mounted: Root[] = [];

const render = async (element: ReactElement = <TeamsComponent />) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(element);
  });
  return host;
};

beforeEach(() => {
  mockRole = 'SUPERADMIN';
  mockConfirmed = false;
  mockToast.mockReset();
  mockFetch.mockReset();
});

afterEach(() => {
  act(() => {
    mounted.splice(0).forEach((root) => root.unmount());
  });
  document.body.innerHTML = '';
});

const classes = (node: Element) => node.className.split(/\s+/);

const buttons = (host: HTMLElement, label: string) =>
  Array.from(host.querySelectorAll('button')).filter(
    (b) => b.textContent === label
  );

describe('the teams tab in the dashboard look', () => {
  it("draws a member's Remove as small red text with no fill, none of its own overrides", async () => {
    const host = await render();
    const removes = buttons(host, 'Remove');

    expect(removes).toHaveLength(2);
    for (const remove of removes) {
      const button = classes(remove);
      expect(button).toEqual(
        expect.arrayContaining([
          'bg-transparent',
          'text-error',
          'h-[32px]',
          'px-[12px]',
          'text-[13px]',
          'rounded-[8px]',
        ])
      );
      for (const override of [
        '!bg-surface2',
        '!h-[24px]',
        'rounded-[4px]',
        'text-[12px]',
        'border',
        'border-muted',
        'bg-quiet',
      ]) {
        expect(button).not.toContain(override);
      }
    }
  });

  it("sets Remove's icon 16px, 6px from its label", async () => {
    const host = await render();

    for (const remove of buttons(host, 'Remove')) {
      const icon = remove.querySelector('svg')!;
      expect(icon.getAttribute('width')).toBe('16');
      expect(icon.getAttribute('height')).toBe('16');
      const line = classes(icon.parentElement!.parentElement!);
      expect(line).toContain('gap-[6px]');
      expect(line).not.toContain('gap-[4px]');
    }
  });

  it('keeps Add another member the medium primary button', async () => {
    const host = await render();
    const [add] = buttons(host, 'Add another member');

    expect(classes(add)).toEqual(
      expect.arrayContaining(['bg-brand', 'h-[40px]'])
    );
  });

  // Its content sits 20px in, 16px at 1025px and below (spec 060 FR-022).
  it('rounds the card 12px and sets the heading 20px semibold', async () => {
    const host = await render();
    const card = host.querySelector('.bg-sixth')!;

    expect(classes(card)).toEqual(
      expect.arrayContaining([
        'bg-sixth',
        'border-fifth',
        'rounded-[12px]',
        'p-[20px]',
        'mobile:p-[16px]',
      ])
    );
    expect(classes(card)).not.toContain('rounded-[4px]');
    expect(classes(card)).not.toContain('p-[24px]');
    expect(classes(host.querySelector('h3')!)).toEqual(
      expect.arrayContaining(['text-[20px]', 'font-[600]'])
    );
  });

  // A window's action row is one height: its buttons are large (spec 060
  // FR-026).
  it("draws the invite window's Send Invitation Link as a large button", async () => {
    const host = await render(<AddMember />);
    const [send] = buttons(host, 'Send Invitation Link');

    expect(classes(send)).toEqual(
      expect.arrayContaining(['h-[44px]', 'px-[20px]'])
    );
  });
});

const roleSelects = (host: HTMLElement) =>
  Array.from(host.querySelectorAll('select'));

const pick = async (select: HTMLSelectElement, value: string) => {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
};

describe("changing a member's role", () => {
  it('gives the choice to the owner only, for each member below them', async () => {
    const owner = await render();
    expect(roleSelects(owner)).toHaveLength(2);

    for (const role of ['ADMIN', 'USER']) {
      mockRole = role;
      expect(roleSelects(await render())).toHaveLength(0);
    }
  });

  it('names each choice for a screen reader', async () => {
    for (const select of roleSelects(await render())) {
      expect(select.getAttribute('aria-label')).toBe('Role');
    }
  });

  it('asks first, and sends nothing when the owner says no', async () => {
    const [select] = roleSelects(await render());
    await pick(select, 'USER');

    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('says when the role changed but the email did not go', async () => {
    mockConfirmed = true;
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ emailFailed: true }),
    });
    const [select] = roleSelects(await render());
    await pick(select, 'USER');

    expect(mockFetch).toHaveBeenCalledWith('/settings/team/u-2', {
      method: 'PUT',
      body: JSON.stringify({ role: 'USER' }),
    });
    expect(mockToast).toHaveBeenCalledWith(
      'Role updated, but the notification email could not be sent',
      'warning'
    );
  });

  it('says plainly that it saved when the email went too', async () => {
    mockConfirmed = true;
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) });
    const [select] = roleSelects(await render());
    await pick(select, 'USER');

    expect(mockToast).toHaveBeenCalledWith('Role updated');
  });

  it('warns when the server refuses, and when it cannot be reached', async () => {
    mockConfirmed = true;
    mockFetch.mockResolvedValueOnce({ ok: false });
    const [select] = roleSelects(await render());
    await pick(select, 'USER');
    expect(mockToast).toHaveBeenLastCalledWith(
      'Could not update the role',
      'warning'
    );

    mockFetch.mockRejectedValueOnce(new Error('offline'));
    await pick(select, 'USER');
    expect(mockToast).toHaveBeenLastCalledWith(
      'Could not update the role',
      'warning'
    );
  });

  it('holds the choice still while the change is being saved', async () => {
    mockConfirmed = true;
    let finish: (value: unknown) => void = () => undefined;
    mockFetch.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const host = await render();
    const [select] = roleSelects(host);
    await pick(select, 'USER');

    expect(roleSelects(host).every((s) => s.disabled)).toBe(true);

    await act(async () => {
      finish({ ok: true, json: async () => ({}) });
    });
    expect(roleSelects(host).some((s) => s.disabled)).toBe(false);
  });
});
