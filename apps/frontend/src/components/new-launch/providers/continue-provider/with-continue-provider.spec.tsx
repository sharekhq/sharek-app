import { act, ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';

// One factory renders the page/account picker for six providers
// (continue-provider/list.tsx), so this is asserted once against a throwaway
// config rather than six times against real ones.
//
// Selection was `bg-brand` — the same solid pomegranate as the Save button
// below it, over the page's own logo (2026-09-14 screenshot). It becomes the
// recessed grey with a brand border. The tick is asserted alongside it because
// a grey fill is a weaker signal than a crimson one, and selection must not
// rest on colour alone once it stops shouting.
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback?: string) => fallback ?? _key,
}));
jest.mock(
  '@gitroom/frontend/components/launches/helpers/use.custom.provider.function',
  () => ({ useCustomProviderFunction: () => ({ get: async () => [] }) })
);
jest.mock('@gitroom/react/form/button', () => ({
  Button: ({ children, onClick, disabled }: any) => (
    <button type="button" onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}));

import { withContinueProvider } from '@gitroom/frontend/components/new-launch/providers/continue-provider/with-continue-provider';

type Item = { id: string; name: string };

const Picker = withContinueProvider<Item, { id: string }>({
  endpoint: 'pages',
  swrKey: 'test-pages',
  titleKey: 'select_page',
  titleDefault: 'Select Page:',
  emptyStateMessages: [{ key: 'none', text: 'Nothing here.' }],
  getItemId: (item) => item.id,
  getSelectionValue: (item) => ({ id: item.id }),
  transformSaveData: (selection) => ({ page: selection.id }),
  isSelected: (item, selection) => selection?.id === item.id,
  renderItem: (item) => <div>{item.name}</div>,
});

const render = async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  await act(async () => {
    createRoot(host).render(
      <Picker
        onSave={async () => undefined}
        existingId={[]}
        initialData={[
          { id: 'a', name: 'Sharek' },
          { id: 'b', name: 'Touriesta' },
        ]}
      />
    );
  });
  return host;
};

const cards = (host: HTMLElement) =>
  Array.from(host.querySelectorAll('.grid > div')) as HTMLElement[];

const pick = async (card: HTMLElement) => {
  await act(async () => {
    card.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

describe('the page picker', () => {
  // `classList`, not `toContain`: the solid fill is `bg-brand` and the
  // selection tint is `bg-brandSoft`, so a substring check cannot tell the
  // defect from the fix — it reads the tint as the thing it is meant to
  // forbid. An exact class token can.
  it('does not fill the picked card with the solid brand', async () => {
    const host = await render();
    await pick(cards(host)[0]);

    expect(cards(host)[0].classList.contains('bg-brand')).toBe(false);
  });

  it('fills it with the selection tint and borders it with the brand', async () => {
    const host = await render();
    await pick(cards(host)[0]);

    expect(cards(host)[0].className).toContain('bg-brandSoft');
    expect(cards(host)[0].className).toContain('border-brand');
  });

  it('does not preview the brand on hover either', async () => {
    const host = await render();

    expect(cards(host)[0].className).not.toContain('hover:bg-brand');
    expect(cards(host)[0].className).toContain('hover:bg-surface2');
  });

  // This shipped once as `bg-surface2`, which is also the hover fill, so the
  // two states were the same colour and an unpicked card under the cursor read
  // as picked. Whatever the selected fill is, it has to differ from hover.
  it('does not paint selection the same colour as hover', async () => {
    const host = await render();
    await pick(cards(host)[0]);
    const picked = cards(host)[0].className;

    const hoverFill = /hover:bg-(\S+)/.exec(picked)![1];

    expect(picked).not.toContain(` bg-${hoverFill}`);
  });

  it('marks the picked card with something that is not a colour', async () => {
    const host = await render();
    await pick(cards(host)[0]);

    expect(cards(host)[0].querySelector('[data-selected-mark]')).toBeTruthy();
    expect(cards(host)[1].querySelector('[data-selected-mark]')).toBeNull();
  });

  it('leaves the unpicked card on the line colour the product uses', async () => {
    const host = await render();

    expect(cards(host)[1].className).toContain('border-line');
  });
});

// Several pages of one login (spec 072, C8a). The picker hands the host the
// pages and, beside them, the name of each as the customer saw it on the card:
// the server answers a failed page by its place in the list it was sent, so
// the host needs a name for that place.
const Several = withContinueProvider<Item, { id: string }>({
  endpoint: 'pages',
  swrKey: 'test-several',
  titleKey: 'select_page',
  titleDefault: 'Select Page:',
  titleMultiple: { key: 'select_pages', text: 'Select Page(s):' },
  emptyStateMessages: [{ key: 'none', text: 'Nothing here.' }],
  getItemId: (item) => item.id,
  getItemName: (item) => item.name,
  getSelectionValue: (item) => ({ id: item.id }),
  transformSaveData: (selection) => ({ page: selection.id }),
  isSelected: (item, selection) => selection?.id === item.id,
  renderItem: (item) => <div>{item.name}</div>,
  multiple: true,
});

const renderSeveral = async (
  props: Partial<ComponentProps<typeof Several>> = {},
  Component: typeof Several = Several
) => {
  const onSave = jest.fn(async () => undefined);
  const host = document.createElement('div');
  document.body.appendChild(host);
  await act(async () => {
    createRoot(host).render(
      <Component
        onSave={onSave}
        existingId={[]}
        allowMultiple={true}
        initialData={[
          { id: 'a', name: 'Sharek' },
          { id: 'b', name: 'Touriesta' },
          { id: 'c', name: 'Third' },
        ]}
        {...props}
      />
    );
  });
  return { host, onSave };
};

const save = async (host: HTMLElement) => {
  const button = Array.from(host.querySelectorAll('button')).find(
    (candidate) => candidate.textContent === 'Save'
  )!;
  await act(async () => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

describe('the picker for several pages', () => {
  it('sends the pages in the order they were picked, with the name of each', async () => {
    const { host, onSave } = await renderSeveral();

    await pick(cards(host)[1]);
    await pick(cards(host)[0]);
    await save(host);

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({ pages: [{ page: 'b' }, { page: 'a' }] }, [
      'Touriesta',
      'Sharek',
    ]);
  });

  it('sends a page once however often its card is tapped', async () => {
    const { host, onSave } = await renderSeveral();

    await pick(cards(host)[0]);
    await pick(cards(host)[1]);
    await pick(cards(host)[1]);
    await pick(cards(host)[1]);
    await save(host);

    expect(onSave).toHaveBeenCalledWith({ pages: [{ page: 'a' }, { page: 'b' }] }, [
      'Sharek',
      'Touriesta',
    ]);
  });

  it('stops the picks of new pages at the room the plan has left', async () => {
    const { host, onSave } = await renderSeveral({ maxNew: 2 });

    await pick(cards(host)[0]);
    await pick(cards(host)[1]);
    await pick(cards(host)[2]);
    await save(host);

    expect(onSave).toHaveBeenCalledWith({ pages: [{ page: 'a' }, { page: 'b' }] }, [
      'Sharek',
      'Touriesta',
    ]);
  });

  it('lets a page that is a channel already be picked beyond the limit, as it takes no slot', async () => {
    const { host, onSave } = await renderSeveral({
      maxNew: 1,
      connectedIds: ['c'],
    });

    await pick(cards(host)[0]);
    await pick(cards(host)[2]);
    await save(host);

    expect(onSave).toHaveBeenCalledWith({ pages: [{ page: 'a' }, { page: 'c' }] }, [
      'Sharek',
      'Third',
    ]);
  });

  it('shows the plural title for several pages and the singular one when only one is allowed', async () => {
    const several = await renderSeveral();
    const single = await renderSeveral({ allowMultiple: false });

    expect(several.host.textContent).toContain('Select Page(s):');
    expect(single.host.textContent).toContain('Select Page:');
    expect(single.host.textContent).not.toContain('Select Page(s):');
  });

  it('sends one page, as before, when the provider allows one', async () => {
    const { host, onSave } = await renderSeveral({ allowMultiple: false });

    await pick(cards(host)[0]);
    await pick(cards(host)[1]);
    await save(host);

    expect(onSave).toHaveBeenCalledWith({ page: 'b' });
  });
});
