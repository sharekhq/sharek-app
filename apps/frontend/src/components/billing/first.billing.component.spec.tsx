import { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';

// A row with a value comes back as key:value, so the feature rows can be read back; everything
// else reads its fallback.
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback: string, options?: { value?: string }) =>
    options?.value !== undefined ? `${key}:${options.value}` : fallback,
}));

// What /billing/embedded answers is the whole question here, and SWR is where
// the component reads it.
let mockEmbedded: Record<string, unknown> | undefined = {};
let mockEmbeddedError: unknown;
const mockMutateCheckout = jest.fn();
jest.mock('swr', () => ({
  __esModule: true,
  default: () => ({
    data: mockEmbedded,
    error: mockEmbeddedError,
    isLoading: false,
    mutate: mockMutateCheckout,
  }),
  useSWRConfig: () => ({ mutate: jest.fn() }),
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => jest.fn(),
}));
const mockLoadStripe = jest.fn<Promise<never>, unknown[]>(
  () => new Promise(() => undefined)
);
jest.mock('@stripe/stripe-js', () => ({
  loadStripe: (...args: unknown[]) => mockLoadStripe(...args),
}));
// The interface language, which the paywall reads for Stripe's locale and the tutorial video.
let mockLanguage = 'ar';
jest.mock('i18next', () => ({
  __esModule: true,
  default: {
    get resolvedLanguage() {
      return mockLanguage;
    },
  },
}));
// The checkout is the only dynamic component given a secret, so it stands in
// as a marker that shows whether Stripe was mounted, and with which secret.
jest.mock('next/dynamic', () => ({
  __esModule: true,
  default: () => (props: { secret?: string }) =>
    'secret' in props ? (
      <span data-testid="checkout" data-secret={props.secret} />
    ) : null,
}));
jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ stripeClient: 'pk_test' }),
}));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => ({ tier: { current: 'FREE' } }),
}));
jest.mock('@gitroom/frontend/components/layout/dubAnalytics', () => ({
  useDubClickId: () => undefined,
}));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ openModal: jest.fn() }),
}));
jest.mock('react-use-cookie', () => ({
  __esModule: true,
  default: () => [''],
}));
jest.mock('@gitroom/frontend/components/billing/use.channel.catalogue', () => ({
  SHOWN_CHANNELS: [],
  useChannelCatalogue: () => ({ remainder: 0 }),
}));
// Scenery around the checkout column.
jest.mock('@gitroom/frontend/components/layout/organization.selector', () => ({
  OrganizationSelector: () => null,
}));
jest.mock('@gitroom/frontend/components/layout/language.component', () => ({
  LanguageComponent: () => null,
}));
jest.mock(
  '@gitroom/frontend/components/new-layout/sentry.feedback.component',
  () => ({
    AttachToFeedbackIcon: () => null,
  })
);
jest.mock(
  '@gitroom/frontend/components/notifications/notification.component',
  () => ({
    __esModule: true,
    default: () => null,
  })
);
jest.mock('@gitroom/frontend/components/ui/logo-text.component', () => ({
  LogoTextComponent: () => null,
}));
// Leaves a mark, so a case can tell whether the checkout offers Log out.
jest.mock('@gitroom/frontend/components/layout/logout.component', () => ({
  LogoutComponent: () => <span data-logout />,
}));
jest.mock(
  '@gitroom/frontend/components/developer/developer.icon.component',
  () => ({
    DeveloperIconComponent: () => null,
  })
);
jest.mock('@gitroom/frontend/components/billing/faq.component', () => ({
  FAQComponent: () => null,
  FAQSection: () => null,
}));
jest.mock('@gitroom/frontend/components/layout/invoices.component', () => ({
  InvoicesComponent: () => <span data-testid="invoices-icon" />,
}));

import { billingFeatures } from '@gitroom/frontend/components/billing/billing.features';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import {
  FirstBillingComponent,
  useBillingFeatures,
} from '@gitroom/frontend/components/billing/first.billing.component';

const mounted: Array<{ unmount: () => void }> = [];
const render = async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(<FirstBillingComponent />);
  });
  return host;
};

afterEach(() => {
  act(() => {
    mounted.splice(0).forEach((root) => root.unmount());
  });
  document.body.innerHTML = '';
});

describe('a refused checkout', () => {
  it('says the subscription is already active when this organization already has one', async () => {
    mockEmbedded = { blocked: true, alreadySubscribed: true };
    const host = await render();

    expect(host.textContent).toContain(
      'Your subscription is already active. Please refresh the page in a moment.'
    );
    expect(host.textContent).not.toContain('Another account with this email');
  });

  it('still points to the other account when another login holds the subscription', async () => {
    mockEmbedded = { blocked: true };
    const host = await render();

    expect(host.textContent).toContain('Another account with this email');
    expect(host.textContent).not.toContain('already active');
  });
});

// /billing/embedded answers a failed Stripe call with an error body and no
// client_secret. Stripe throws when its checkout is mounted without one, which
// left the payment column blank with nothing to act on.
describe('a checkout the server could not prepare', () => {
  afterEach(() => {
    mockEmbeddedError = undefined;
    mockMutateCheckout.mockClear();
  });

  it('says so and offers a retry, without mounting Stripe', async () => {
    mockEmbedded = { statusCode: 400, message: "No such customer: 'x'" };
    const host = await render();

    expect(host.textContent).toContain(
      'The payment form could not be loaded. Please try again in a moment.'
    );
    expect(host.querySelector('[data-testid="checkout"]')).toBeNull();

    const retry = Array.from(host.querySelectorAll('button')).find(
      (button) => button.textContent === 'Try Again'
    );
    expect(retry).toBeDefined();
    await act(async () => {
      retry?.click();
    });
    expect(mockMutateCheckout).toHaveBeenCalledTimes(1);
  });

  it('says the same when the request itself failed', async () => {
    mockEmbedded = undefined;
    mockEmbeddedError = new Error('Failed to fetch');
    const host = await render();

    expect(host.textContent).toContain(
      'The payment form could not be loaded. Please try again in a moment.'
    );
    expect(host.querySelector('[data-testid="checkout"]')).toBeNull();
  });

  it('mounts the checkout with the secret once the server returns one', async () => {
    mockEmbedded = { client_secret: 'cs_test_secret' };
    const host = await render();

    expect(
      host
        .querySelector('[data-testid="checkout"]')
        ?.getAttribute('data-secret')
    ).toBe('cs_test_secret');
    expect(host.textContent).not.toContain('Please try again in a moment');
  });
});

describe('the paywall', () => {
  it('loads Stripe.js in the interface language', async () => {
    mockLanguage = 'ar';
    await render();

    expect(mockLoadStripe).toHaveBeenCalledWith('pk_test', { locale: 'ar' });
  });

  it('carries the invoice history icon in its header', async () => {
    mockEmbedded = {};
    const host = await render();

    expect(host.querySelector('[data-testid="invoices-icon"]')).not.toBeNull();
  });

  // With no plan yet the checkout is the whole screen, so it keeps its own Log out (FR-021).
  it('keeps Log out in its header', async () => {
    mockEmbedded = {};
    const host = await render();

    expect(host.querySelectorAll('[data-logout]')).toHaveLength(1);
  });
});

describe("the plans' feature rows", () => {
  let rows: Array<{ key: string; label: string }> = [];
  const Rows = ({ tier }: { tier: string }): null => {
    const features = useBillingFeatures(tier);
    useEffect(() => {
      rows = features;
    }, [features]);
    return null;
  };

  // The billing page's cards read the same hook, so this is Sharek's list there too.
  it.each(['STANDARD', 'TEAM', 'PRO', 'ULTIMATE'])(
    "are Sharek's billingFeatures() for %s, through t(key, default, feature)",
    async (tier) => {
      const host = document.createElement('div');
      const root = createRoot(host);
      mounted.push(root);
      await act(async () => {
        root.render(<Rows tier={tier} />);
      });

      const expected = billingFeatures(pricing[tier]);
      expect(rows.map((row) => row.key)).toEqual(expected.map((f) => f.key));
      expect(rows.map((row) => row.label)).toEqual(
        expected.map((f) =>
          f.value !== undefined ? `${f.key}:${f.value}` : f.defaultValue
        )
      );
    }
  );

  // Upstream's glue rendered "Unlimited posts per month" and "AI copilots"; Sharek's list never
  // names them.
  it("never lists upstream's retired rows", async () => {
    const host = document.createElement('div');
    const root = createRoot(host);
    mounted.push(root);
    await act(async () => {
      root.render(<Rows tier="PRO" />);
    });

    expect(rows.map((row) => row.key)).not.toEqual(
      expect.arrayContaining(['billing_ai_copilots'])
    );
    expect(rows.map((row) => row.label).join(' ')).not.toMatch(
      /Unlimited posts per month/
    );
  });

  // Automations are off and every plan has 0 runs: no plan names them.
  it.each(['STANDARD', 'TEAM', 'PRO', 'ULTIMATE'])(
    'has no automations row on %s',
    async (tier) => {
      const host = document.createElement('div');
      const root = createRoot(host);
      mounted.push(root);
      await act(async () => {
        root.render(<Rows tier={tier} />);
      });

      expect(rows.length).toBeGreaterThan(0);
      expect(rows.map((row) => row.key).join(' ')).not.toMatch(/automation/);
    }
  );
});

// The checkout with no plan takes the app's heading sizes and card edges (FR-032, decisions D14).
describe("the checkout's look", () => {
  const classesOf = (element: Element | undefined) =>
    Array.from(element?.classList ?? []);
  const cardOf = (host: HTMLElement, text: string) =>
    Array.from(host.querySelectorAll('div')).find(
      (div) =>
        div.classList.contains('mt-[24px]') &&
        div.classList.contains('p-[24px]') &&
        (div.textContent ?? '').includes(text)
    );
  const leaf = (host: HTMLElement, text: string) =>
    Array.from(host.querySelectorAll('div')).find(
      (div) => div.textContent === text
    );

  it.each([
    [
      'the refused checkout',
      () => {
        mockEmbedded = { blocked: true, alreadySubscribed: true };
      },
      'Your subscription is already active.',
    ],
    [
      'the checkout Stripe could not load',
      () => {
        mockEmbedded = {};
        mockLoadStripe.mockImplementationOnce(() =>
          Promise.reject(new Error('blocked'))
        );
      },
      'Please disable ad blockers',
    ],
    [
      'the checkout the server could not prepare',
      () => {
        mockEmbedded = { statusCode: 400, message: 'x' };
      },
      'Please try again in a moment.',
    ],
  ])(
    "gives %s's info card a 12px radius and a 1px border",
    async (_what, arrange, text) => {
      arrange();
      const host = await render();

      const card = classesOf(cardOf(host, text));
      expect(card).toEqual(
        expect.arrayContaining([
          'rounded-[12px]',
          'border',
          'border-newColColor',
        ])
      );
      expect(card).not.toContain('rounded-[20px]');
      expect(card).not.toContain('border-[1.5px]');
    }
  );

  it('gives every plan tile a 12px radius and a 1px border', async () => {
    mockEmbedded = {};
    const host = await render();

    const tiles = Array.from(host.querySelectorAll('div')).filter((div) =>
      div.classList.contains('w-[266px]')
    );
    expect(tiles.length).toBeGreaterThan(1);
    tiles.forEach((tile) => {
      expect(classesOf(tile)).toEqual(
        expect.arrayContaining(['rounded-[12px]', 'border'])
      );
      expect(classesOf(tile)).not.toContain('rounded-[20px]');
      expect(classesOf(tile)).not.toContain('border-[1.5px]');
    });
  });

  it('sets the hero at 32px semibold, never 46px', async () => {
    mockEmbedded = {};
    const host = await render();

    const heroes = Array.from(host.querySelectorAll('div')).filter((div) =>
      div.classList.contains('text-balance')
    );
    expect(heroes).toHaveLength(2);
    heroes.forEach((hero) => {
      expect(classesOf(hero)).toEqual(
        expect.arrayContaining(['text-[32px]', 'font-[600]'])
      );
      expect(classesOf(hero)).not.toContain('text-[46px]');
    });
  });

  it.each(['Choose a Plan', 'Features'])(
    'sets the %s heading at 20px semibold, never bold',
    async (heading) => {
      mockEmbedded = {};
      const host = await render();

      const element = classesOf(leaf(host, heading));
      expect(element).toEqual(
        expect.arrayContaining(['text-[20px]', 'font-[600]'])
      );
      expect(element).not.toContain('font-[700]');
    }
  );

  it('writes no text-[white]', async () => {
    mockEmbedded = {};
    const host = await render();

    const classes = Array.from(host.querySelectorAll('[class]'), (element) =>
      Array.from(element.classList)
    ).flat();
    expect(classes).toContain('bg-brand');
    expect(classes).not.toContain('text-[white]');
  });
});
