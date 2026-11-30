// The checkout's order summary and applied coupon, on a harness that mocks Stripe's checkout
// entry (the provider, a payment form that reports ready, and a checkout carrying a promo code),
// the cookie, the theme emitter and the toaster. Each amount glued to a sign or a bracket is
// isolated left to right, so Arabic reads it in order (FR-016).
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Stripe } from '@stripe/stripe-js';

// Returns the English default with its {{placeholders}} filled, so a case reads the sentence the
// customer reads.
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT:
    () => (_key: string, fallback: string, options?: Record<string, unknown>) =>
      (fallback || '').replace(/{{(\w+)}}/g, (_m, name) =>
        String(options?.[name] ?? '')
      ),
}));
jest.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: jest.fn() }),
}));
jest.mock('@gitroom/frontend/components/layout/mode.component', () => ({
  modeEmitter: { on: jest.fn(), removeAllListeners: jest.fn() },
}));
// Like the library's getCookie: the saved mode, else the hook's initial value.
let mockMode = 'dark';
jest.mock('react-use-cookie', () => ({
  __esModule: true,
  default: (_key: string, initial = '') => [mockMode || initial, jest.fn()],
}));

// A trial on Team with a 10% promotion code: the breakdown shows the discount, the next payment
// and the applied code.
const mockCheckout = {
  lineItems: [{ name: 'Team', unitAmount: { amount: '$45.00' } }],
  discountAmounts: [
    {
      amount: '$4.50',
      displayName: 'Launch',
      promotionCode: 'LAUNCH10',
      percentOff: 10,
    },
  ],
  total: { total: { amount: '$0.00' } },
  recurring: {
    interval: 'month',
    dueNext: { total: { amount: '$40.50' } },
    trial: { trialEnd: 1794528000 },
  },
  applyPromotionCode: jest.fn(),
  removePromotionCode: jest.fn(),
  confirm: jest.fn(),
};
// The breakdown and the coupon render only once the payment form reports ready. The provider
// records the appearance it is given, which colours Stripe's own fields.
type Appearance = {
  variables: Record<string, string>;
  rules: Record<string, Record<string, string>>;
};
let mockAppearance: Appearance | undefined;
jest.mock('@stripe/react-stripe-js/checkout', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    CheckoutProvider: ({
      children,
      options,
    }: {
      children: unknown;
      options: { elementsOptions: { appearance: Appearance } };
    }) => {
      mockAppearance = options.elementsOptions.appearance;
      return children;
    },
    PaymentElement: ({ onReady }: { onReady: () => void }) => {
      useEffect(() => onReady(), [onReady]);
      return null;
    },
    BillingAddressElement: () => null,
    useCheckout: () => ({ type: 'success', checkout: mockCheckout }),
  };
});

import { EmbeddedBilling } from '@gitroom/frontend/components/billing/embedded.billing';
import { buttonClassName } from '@gitroom/react/form/button';

const mounted: Array<{ unmount: () => void }> = [];
const render = async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(
      <EmbeddedBilling
        stripe={Promise.resolve({} as Stripe)}
        secret="cs_test_secret"
        showCoupon
      />
    );
  });
  return host;
};
const isolated = (host: HTMLElement) =>
  Array.from(host.querySelectorAll('bdi[dir="ltr"]'), (bdi) => bdi.textContent);

afterEach(() => {
  act(() => {
    mounted.splice(0).forEach((root) => root.unmount());
  });
  document.body.innerHTML = '';
  jest.clearAllMocks();
  mockMode = 'dark';
  mockAppearance = undefined;
});

describe('the checkout amounts', () => {
  it('shows the discount, the next payment and the applied code', async () => {
    const host = await render();

    expect(host.textContent).toContain('-$4.50');
    expect(host.textContent).toContain('Then $40.50 on');
    expect(host.textContent).toContain('LAUNCH10applied (-10%)');
  });

  it.each([
    ['the discount', '-$4.50'],
    ['the next payment', '$40.50'],
    ["the applied code's saving", '(-10%)'],
  ])('keeps %s, %s, in reading order', async (_what, amount) => {
    const host = await render();

    expect(isolated(host)).toContain(amount);
  });
});

// The checkout's headings and coupon form take the app's sizes (FR-032, decisions D14).
describe("the checkout's look", () => {
  const classesOf = (element: Element | null | undefined) =>
    Array.from(element?.classList ?? []);
  const headingOf = (host: HTMLElement, text: string) =>
    Array.from(host.querySelectorAll('h4')).find(
      (h4) => h4.textContent === text
    );

  it('sets the order summary heading at 20px semibold, never bold', async () => {
    const host = await render();

    const heading = classesOf(headingOf(host, 'Order Summary'));
    expect(heading).toEqual(
      expect.arrayContaining(['text-[20px]', 'font-[600]'])
    );
    expect(heading).not.toContain('font-[700]');
  });

  describe('with the coupon form open', () => {
    // No code is applied yet, so the form can open.
    const applied = mockCheckout.discountAmounts;
    beforeEach(() => {
      mockCheckout.discountAmounts = [];
    });
    afterEach(() => {
      mockCheckout.discountAmounts = applied;
    });
    const openForm = async () => {
      const host = await render();
      const link = Array.from(host.querySelectorAll('button')).find(
        (button) => button.textContent === 'Have a discount coupon?'
      );
      await act(async () => {
        link?.click();
      });
      return host;
    };

    it('sets its heading at 16px semibold', async () => {
      const host = await openForm();

      const heading = classesOf(headingOf(host, 'Discount Coupon'));
      expect(heading).toEqual(
        expect.arrayContaining(['text-[16px]', 'font-[600]'])
      );
      expect(heading).not.toContain('text-[18px]');
    });

    it('makes the field 40px high, 44px under a finger as Apply is', async () => {
      const host = await openForm();

      const field = classesOf(
        host.querySelector('input[placeholder="Enter coupon code"]')
      );
      expect(field).toContain('h-[40px]');
      expect(field).toContain('coarse:h-[44px]');
      expect(field).not.toContain('h-[44px]');
    });

    it('makes Apply the secondary medium button', async () => {
      const host = await openForm();

      const apply = classesOf(
        Array.from(host.querySelectorAll('button')).find(
          (button) => button.textContent === 'Apply'
        )
      );
      expect(apply).toEqual(
        expect.arrayContaining(
          buttonClassName({ variant: 'secondary', size: 'medium' }).split(' ')
        )
      );
      expect(apply).not.toContain('bg-boxFocused');
    });
  });
});

// Stripe's fields take the page's theme, which is light unless dark is saved (spec 068).
describe("the payment form's colours", () => {
  const colours = () => ({
    text: mockAppearance?.variables.colorText,
    background: mockAppearance?.variables.colorBackground,
    input: mockAppearance?.rules['.Input'].backgroundColor,
  });
  const light = { text: '#1A1413', background: '#F7F5F4', input: '#F7F5F4' };
  const dark = { text: '#F7F1EF', background: '#1D1518', input: '#1D1518' };

  it('uses the light colours when no theme is saved', async () => {
    mockMode = '';
    await render();

    expect(colours()).toEqual(light);
  });

  it('uses the dark colours when dark is saved', async () => {
    mockMode = 'dark';
    await render();

    expect(colours()).toEqual(dark);
  });

  it('uses the light colours for an unknown saved value', async () => {
    mockMode = 'purple';
    await render();

    expect(colours()).toEqual(light);
  });
});
