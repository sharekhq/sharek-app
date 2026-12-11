// Finding 69 (spec 021): the post card's actions were revealed inside the
// strip, and the week grid gives that strip a 58px column — ~200px of coarse
// controls, ~79px on the mouse path, painting over the days on either side.
// `coarse:hidden` bought the touch half at the cost of the actions; this
// component buys both by taking the list out of the cell entirely.
//
// What is pinned here is that contract: nothing but the trigger is in the cell
// until it is asked for, and what opens is positioned against the viewport
// rather than laid out in the column. The pixel geometry is the probe's job —
// happy-dom has no layout — so these assert the structure that makes the
// geometry impossible to get wrong.
import { act, createRef, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback: string) => fallback,
}));

import {
  MENU_ICON,
  MENU_ICON_DANGER,
  MENU_ITEM,
  MENU_PANEL,
  PostAction,
  PostActionsMenu,
  PostActionsMenuHandle,
} from '@gitroom/frontend/components/launches/post.actions.menu';

const calls: string[] = [];

const actions = (): PostAction[] => [
  {
    key: 'duplicate',
    icon: <i data-testid="icon-duplicate" />,
    label: 'Duplicate Post',
    onClick: () => calls.push('duplicate'),
  },
  {
    key: 'preview',
    icon: <i data-testid="icon-preview" />,
    label: 'Preview Post',
    onClick: () => calls.push('preview'),
  },
  {
    key: 'delete',
    icon: <i data-testid="icon-delete" />,
    label: 'Delete Post',
    onClick: () => calls.push('delete'),
    danger: true,
  },
];

const mounted: Array<{ unmount: () => void }> = [];
let host: HTMLElement;

// the post card's menu, unless a case gives it a trigger of its own
const mount = async (list: PostAction[] = actions(), trigger?: ReactNode) => {
  calls.length = 0;
  host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(
      <PostActionsMenu actions={list} label="Post actions" trigger={trigger} />
    );
  });
};

// a month chip's menu, which what owns it opens and closes through its ref
const mountHeld = async () => {
  calls.length = 0;
  const menu = createRef<PostActionsMenuHandle>();
  host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(
      <PostActionsMenu
        ref={menu}
        held
        actions={actions()}
        label="Post actions"
      />
    );
  });
  return menu;
};

const trigger = () =>
  host.querySelector('[aria-haspopup="menu"]') as HTMLElement;
const panel = () => document.querySelector('[role="menu"]');
const labels = () =>
  [...document.querySelectorAll('[role="menuitem"]')].map((n) =>
    (n.textContent || '').trim()
  );
const menuItem = (label: string) =>
  [...document.querySelectorAll('[role="menuitem"]')].find((n) =>
    (n.textContent || '').includes(label)
  )!;

const click = async (node: Element) => {
  await act(async () => {
    node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

const press = async (node: Element, key: string) => {
  await act(async () => {
    node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
};

afterEach(() => {
  mounted.splice(0).forEach((root) => act(() => root.unmount()));
  document.body.innerHTML = '';
});

describe('post actions menu', () => {
  it('puts nothing in the cell but the trigger until it is asked for', async () => {
    await mount();

    expect(trigger()).toBeTruthy();
    expect(panel()).toBeNull();
    // The icons themselves are what used to be laid out in the 58px column.
    expect(host.querySelector('[data-testid="icon-duplicate"]')).toBeNull();
  });

  it('opens the full list on click', async () => {
    await mount();
    await click(trigger());

    expect(labels()).toEqual(['Duplicate Post', 'Preview Post', 'Delete Post']);
  });

  it('opens against the viewport, not inside the column', async () => {
    await mount();
    await click(trigger());

    // `fixed` is the whole point: a panel positioned in the cell would inherit
    // the 58px the actions never fitted.
    expect(panel()!.className.split(' ')).toContain('fixed');
    expect((panel() as HTMLElement).style.left).not.toBe('');
    expect((panel() as HTMLElement).style.top).not.toBe('');
  });

  it('runs the action it was asked for, once, and closes', async () => {
    await mount();
    await click(trigger());
    await click(menuItem('Preview'));

    expect(calls).toEqual(['preview']);
    expect(panel()).toBeNull();
  });

  // Open Post opens its tab from the action, and a browser only lets a page
  // open one inside the click that asked for it: an action run a tick later
  // is blocked as a popup.
  it('runs the action inside the click that chose it', async () => {
    await mount();
    await click(trigger());

    // A synchronous act runs no timer, so an action deferred past the click
    // has not run when the assertion reads the calls.
    act(() => {
      menuItem('Preview').dispatchEvent(
        new MouseEvent('click', { bubbles: true })
      );
    });

    expect(calls).toEqual(['preview']);
  });

  it('closes on a press elsewhere without running anything', async () => {
    await mount();
    await click(trigger());
    expect(panel()).toBeTruthy();

    // useClickOutside listens on mousedown/touchstart, so that is what closing
    // it actually looks like.
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });

    expect(panel()).toBeNull();
    expect(calls).toEqual([]);
  });

  it('reports its state to assistive technology', async () => {
    await mount();

    expect(trigger().getAttribute('aria-label')).toBe('Post actions');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');

    await click(trigger());

    expect(trigger().getAttribute('aria-expanded')).toBe('true');
  });

  it('opens from the keyboard, the way a button does', async () => {
    await mount();

    await act(async () => {
      trigger().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
    });

    expect(panel()).toBeTruthy();
  });

  // calendar.tsx:1172 paints the card's strip `text-white` when the post's first
  // tag carries a colour, and the panel is a DOM child of that strip however far
  // from it `fixed` puts it on screen. So a tagged post opened a white list on a
  // white surface: every label and every icon inherited the strip's colour, and
  // only the `text-error` delete icon was left visible. The panel names its own
  // foreground so nothing the card does to its text can reach inside it.
  it('keeps its own foreground colour inside a tag-coloured strip', async () => {
    await mount();
    // The two declarations Tailwind emits for this config, so the cascade under
    // test is the app's: `text-white` from calendar.tsx:1172 on the strip, and
    // the panel's own colour resolving through the body token (colors.scss).
    const style = document.createElement('style');
    style.textContent = `
      :root { --ink: #1A1413; --new-btn-text: var(--ink); }
      .text-white { color: rgb(255 255 255); }
      .text-textColor { color: var(--new-btn-text); }
    `;
    document.body.appendChild(style);
    host.className = 'text-white';

    await click(trigger());

    // Labels and non-danger icons both take this colour; `currentColor` carries
    // it into the SVGs.
    const item = document.querySelector('[role="menuitem"]') as HTMLElement;
    expect(getComputedStyle(item).color).not.toBe('rgb(255 255 255)');
    expect(getComputedStyle(item).color).toBe('#1A1413');
  });

  // The dots were painted only under the pointer (`hidden group-hover:block`),
  // so on a mouse the strip advertised nothing: the only way to learn a post
  // had actions was to hover it and notice something appear. Coarse pointers
  // have always had them outright, because there is no hover to wait for —
  // this is the same answer for the mouse.
  it('shows the dots whether or not the pointer is on the card', async () => {
    await mount();

    const dots = trigger().querySelector('svg')!;
    expect(dots.getAttribute('class')).not.toContain('hidden');
  });

  // calendar.tsx:1218 hangs the provider's platform badge off the avatar at
  // `z-10`, and the card body is a later sibling of the strip. The trigger used
  // to carry `z-[10]` itself, which made it a stacking context: the panel's
  // `z-[100]` then resolved *inside* the trigger rather than against the card,
  // so the whole list travelled at the trigger's 10 and lost the tie to the
  // badge on tree order. The provider's icon painted through the open menu.
  // Nothing in the strip needs a z-index — being positioned already puts the
  // trigger over the tag name — so the panel keeps its own.
  it('does not trap the panel under the card that opened it', async () => {
    await mount();

    expect(
      trigger()
        .className.split(' ')
        .filter((name) => name.startsWith('z-'))
    ).toEqual([]);
  });

  // Rows that run an action on click and answer nothing on hover read as a
  // caption list. `boxHover` is `--surface-2` against the panel's `--surface`,
  // the pairing launches.component.tsx:234 uses for a row on the same plane.
  it('marks the row the pointer is on', async () => {
    await mount();
    await click(trigger());

    [...document.querySelectorAll('[role="menuitem"]')].forEach((item) => {
      expect(item.className).toContain('hover:bg-boxHover');
    });
  });

  // A month chip at 1025px and below has no room for the button: what owns the
  // chip opens the list through the ref when a finger holds it still
  // (calendar.tsx). The menu covers the chip without taking its touches, and
  // its list takes them back.
  it('opens a held menu through its ref, with no button and touches let through', async () => {
    const menu = createRef<PostActionsMenuHandle>();
    host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    mounted.push(root);
    await act(async () => {
      root.render(
        <PostActionsMenu
          ref={menu}
          held
          actions={actions()}
          label="Post actions"
        />
      );
    });

    expect(trigger()).toBeNull();
    expect(host.querySelector('svg')).toBeNull();
    expect(
      (host.firstElementChild as HTMLElement).className.split(' ')
    ).toEqual(
      expect.arrayContaining(['hidden', 'mobile:block', 'pointer-events-none'])
    );

    act(() => menu.current!.open());

    expect(labels()).toEqual(['Duplicate Post', 'Preview Post', 'Delete Post']);
    expect(panel()!.className.split(' ')).toContain('pointer-events-auto');
    expect(panel()!.getAttribute('aria-label')).toBe('Post actions');

    act(() => menu.current!.close());

    expect(panel()).toBeNull();
  });

  it('drops an action the post does not have', async () => {
    await mount(actions().filter((a) => a.key !== 'preview'));
    await click(trigger());

    expect(labels()).toEqual(['Duplicate Post', 'Delete Post']);
  });

  // The channel list's + and the chat's ⋯ are buttons of their own, not a
  // card's strip: what they are given is what they draw, and they stay the
  // same menu button to assistive technology.
  it('draws the trigger it is given in place of the strip', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    mounted.push(root);
    await act(async () => {
      root.render(
        <PostActionsMenu
          actions={actions()}
          label="Add a channel"
          trigger={<i data-testid="icon-plus" />}
          triggerClassName="flex items-center justify-center w-[32px] h-[32px] rounded-[8px]"
        />
      );
    });

    expect(trigger().querySelector('[data-testid="icon-plus"]')).toBeTruthy();
    expect(trigger().querySelector('svg')).toBeNull();
    expect(trigger().className.split(' ')).toEqual(
      expect.arrayContaining(['w-[32px]', 'h-[32px]'])
    );
    expect(trigger().className.split(' ')).not.toContain('absolute');
    expect(trigger().className.split(' ')).not.toContain('inset-0');
    expect(trigger().getAttribute('aria-label')).toBe('Add a channel');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');

    await click(trigger());

    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(labels()).toEqual(['Duplicate Post', 'Preview Post', 'Delete Post']);
  });

  // The + menu explains each of its two choices under its name (research R6),
  // in the small muted line the app writes such notes in.
  it('shows a hint under its label, and an action without one as before', async () => {
    await mount(
      actions().map((action) =>
        action.key === 'preview'
          ? { ...action, hint: 'Shows it as it will publish' }
          : action
      )
    );
    await click(trigger());

    const plain = menuItem('Duplicate');
    expect(plain.children.length).toBe(2);
    expect(plain.lastElementChild!.className).toBe('text-[14px]');
    expect(plain.lastElementChild!.textContent).toBe('Duplicate Post');
    expect(plain.querySelector('.text-muted')).toBeNull();

    expect(document.querySelectorAll('[role="menuitem"]').length).toBe(3);
    const item = menuItem('Preview');
    const hint = [...item.querySelectorAll('*')].find(
      (n) => n.textContent === 'Shows it as it will publish'
    );
    expect(hint).toBeTruthy();
    expect(hint!.className.split(' ')).toEqual(
      expect.arrayContaining(['text-[12px]', 'font-[400]', 'text-muted'])
    );
    expect(hint!.parentElement).not.toBe(item);
    expect(hint!.previousElementSibling!.textContent).toBe('Preview Post');
  });

  // The list's padding and the gaps of the list and of each item, by class.
  const spacing = (node: Element) =>
    node.className
      .split(' ')
      .filter((name) => /^(?:p[xy]?|gap)-/.test(name))
      .sort();

  // A list with hints is spaced as the canvas draws the channel list's +: 6px
  // inside its edge, its items touching, 10px between an icon and its text. Its
  // hints get 210px, so English's two read on one line and two, and "to" no
  // longer sits alone on a line.
  it('spaces a list with hints as the canvas does', async () => {
    await mount(
      actions().map((action) =>
        action.key === 'preview'
          ? { ...action, hint: 'Shows it as it will publish' }
          : action
      )
    );
    await click(trigger());

    expect(spacing(panel()!)).toEqual(['p-[6px]']);
    for (const item of document.querySelectorAll('[role="menuitem"]')) {
      expect(spacing(item)).toEqual(['gap-[10px]', 'px-[10px]', 'py-[8px]']);
    }
  });

  // The post card's lists, its button's and a month chip's held one, have no
  // trigger of their own and no hints, and are spaced as Samy's chat menu is
  // all the same (FR-035): every ⋯ list in the app has one spacing.
  it.each([
    [
      'with no trigger',
      async () => {
        await mount();
        await click(trigger());
      },
    ],
    [
      'held',
      async () => {
        const menu = await mountHeld();
        act(() => menu.current!.open());
      },
    ],
  ])('spaces the post card list %s as the chat menu', async (_name, open) => {
    await open();

    expect(spacing(panel()!)).toEqual(['p-[6px]']);
    for (const item of document.querySelectorAll('[role="menuitem"]')) {
      expect(spacing(item)).toEqual(['gap-[10px]', 'px-[10px]', 'py-[8px]']);
    }
  });

  // A menu that is a button of its own, the chat's ⋯ among them, is spaced as
  // the canvas draws its menus, hints or none (Look T074, M12). Only a list
  // with hints takes their width.
  it('spaces a list with its own trigger as the canvas does, without hints too', async () => {
    await mount(actions(), <i data-testid="icon-dots" />);
    await click(trigger());

    expect(spacing(panel()!)).toEqual(['p-[6px]']);
    expect(panel()!.className).not.toMatch(/min-w-|max-w-/);
    for (const item of document.querySelectorAll('[role="menuitem"]')) {
      expect(spacing(item)).toEqual(['gap-[10px]', 'px-[10px]', 'py-[8px]']);
    }
  });

  // The look of every ⋯ list is stated once, by name, and upstream's channel ⋯
  // (menu/menu.tsx), which draws its own rows, takes it from here.
  describe('the shared look', () => {
    const classes = (node: Element) => node.className.split(' ').sort();
    const look = (...names: string[]) => names.join(' ').split(' ').sort();
    const hinted = () =>
      actions().map((action) =>
        action.key === 'preview'
          ? { ...action, hint: 'Shows it as it will publish' }
          : action
      );

    it('exports the classes of the chat menu, its items with a focus ring', () => {
      expect(MENU_PANEL).toBe(
        'fixed bg-newBgColorInner text-textColor shadow-menu flex flex-col z-[100] rounded-[8px] border border-tableBorder text-nowrap cursor-default p-[6px]'
      );
      expect(MENU_ITEM).toBe(
        'flex items-center gap-[10px] min-h-[36px] coarse:min-h-[44px] py-[8px] px-[10px] rounded-[8px] text-[14px] font-[500] cursor-pointer hover:bg-boxHover transition-colors focus-visible:ring-2 focus-visible:ring-brand'
      );
      expect(MENU_ICON).toBe('flex text-muted [&_svg]:size-4');
      expect(MENU_ICON_DANGER).toBe('flex text-error');
    });

    it('draws a list without hints in MENU_PANEL alone', async () => {
      await mount();
      await click(trigger());

      expect(classes(panel()!)).toEqual(look(MENU_PANEL));
    });

    it('gives a list with hints their width, and nothing else', async () => {
      await mount(hinted());
      await click(trigger());

      expect(classes(panel()!)).toEqual(
        look(MENU_PANEL, 'min-w-[260px] max-w-[270px]')
      );
    });

    it('lets a held list take the touches back, and nothing else', async () => {
      const menu = await mountHeld();
      act(() => menu.current!.open());

      expect(classes(panel()!)).toEqual(
        look(MENU_PANEL, 'pointer-events-auto')
      );
    });

    it('draws every item in MENU_ITEM, with a hint or without', async () => {
      await mount(hinted());
      await click(trigger());

      const items = Array.from(document.querySelectorAll('[role="menuitem"]'));
      expect(items.length).toBe(3);
      for (const item of items) {
        expect(classes(item)).toEqual(look(MENU_ITEM));
      }
    });

    // Every row is one height and one weight, 44px under a finger (FR-028).
    it('draws an item at least 36px tall, 44px under a finger, at 14px medium', async () => {
      await mount(hinted());
      await click(trigger());

      for (const item of Array.from(
        document.querySelectorAll('[role="menuitem"]')
      )) {
        expect(classes(item)).toEqual(
          expect.arrayContaining([
            'min-h-[36px]',
            'coarse:min-h-[44px]',
            'text-[14px]',
            'font-[500]',
            'px-[10px]',
            'rounded-[8px]',
            'focus-visible:ring-2',
            'focus-visible:ring-brand',
          ])
        );
      }
    });

    it('boxes a danger item icon in MENU_ICON_DANGER', async () => {
      await mount();
      await click(trigger());

      expect(classes(menuItem('Delete').firstElementChild!)).toEqual(
        look(MENU_ICON_DANGER)
      );
    });

    // MENU_ITEM centres its children; beside a label and its hint the icon
    // stays level with the label from the top of the item.
    it('keeps a hinted item icon level with its label', async () => {
      await mount(hinted());
      await click(trigger());

      expect(classes(menuItem('Preview').firstElementChild!)).toEqual(
        look('flex self-start mt-[2px]')
      );
    });

    // The callers pass their icons at the size and colour they want them.
    it('boxes a plain item icon in flex alone', async () => {
      await mount();
      await click(trigger());

      expect(classes(menuItem('Duplicate').firstElementChild!)).toEqual([
        'flex',
      ]);
    });
  });

  // An item a keyboard can reach but only a click can run leaves the keyboard
  // user stranded on it (FR-052).
  it.each([
    ['Enter', 'Enter'],
    ['Space', ' '],
  ])('runs a focused item on %s, once, and closes', async (_name, key) => {
    await mount();
    await click(trigger());
    const item = menuItem('Preview') as HTMLElement;
    item.focus();
    expect(document.activeElement).toBe(item);

    for (const other of ['a', 'Tab', 'ArrowDown']) {
      await press(item, other);
    }

    expect(calls).toEqual([]);
    expect(panel()).toBeTruthy();

    await press(item, key);

    expect(calls).toEqual(['preview']);
    expect(panel()).toBeNull();
  });

  // The + menu opens inside SplitPanel's sheet, which closes on an Escape heard
  // on the document (split.panel.tsx). While the list is open Escape is the
  // list's: it closes the list and the sheet stays. Closed, it is the sheet's.
  it('keeps Escape to itself while open, and passes it on when closed', async () => {
    const documentEscape = jest.fn();
    document.addEventListener('keydown', documentEscape);
    await mount();

    await press(trigger(), 'Escape');
    expect(documentEscape).toHaveBeenCalledTimes(1);

    await click(trigger());
    await press(menuItem('Preview'), 'Escape');
    expect(panel()).toBeNull();
    expect(documentEscape).toHaveBeenCalledTimes(1);

    await press(trigger(), 'Escape');
    document.removeEventListener('keydown', documentEscape);

    expect(documentEscape).toHaveBeenCalledTimes(2);
  });

  it('takes an Escape pressed on its own trigger while open', async () => {
    const documentEscape = jest.fn();
    document.addEventListener('keydown', documentEscape);
    await mount();

    await click(trigger());
    await press(trigger(), 'Escape');
    document.removeEventListener('keydown', documentEscape);

    expect(panel()).toBeNull();
    expect(documentEscape).not.toHaveBeenCalled();
  });

  // Something else on the page can have the focus while the list is open, a
  // field or a dialog, and its Escape is its own.
  it('leaves an Escape pressed outside it alone, and stays open', async () => {
    const documentEscape = jest.fn();
    document.addEventListener('keydown', documentEscape);
    await mount();
    const field = document.createElement('input');
    document.body.appendChild(field);

    await click(trigger());
    field.focus();
    await press(field, 'Escape');
    document.removeEventListener('keydown', documentEscape);

    expect(documentEscape).toHaveBeenCalledTimes(1);
    expect(panel()).toBeTruthy();
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(field);
  });

  // With nothing focused the Escape is no one else's: a held menu, opened by a
  // finger, never has the focus (calendar.month.hold.spec.tsx).
  it('takes an Escape pressed with nothing focused', async () => {
    const documentEscape = jest.fn();
    document.addEventListener('keydown', documentEscape);
    await mount();

    await click(trigger());
    await press(document.body, 'Escape');
    document.removeEventListener('keydown', documentEscape);

    expect(panel()).toBeNull();
    expect(documentEscape).not.toHaveBeenCalled();
  });

  // Near the bottom of the screen the list used to be pulled up over the post
  // that opened it, so a finger still holding a month chip ended up on a menu
  // item and lit it. Where nothing fits below, it opens above.
  describe('placed against the post it opened from', () => {
    const PANEL_HEIGHT = 150;

    // happy-dom lays nothing out: the trigger answers the box it is given, and
    // the list a 150px box wherever its `top` puts it.
    const layout = (box: { top: number; bottom: number }) =>
      jest
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockImplementation(function (this: HTMLElement) {
          const top =
            this.getAttribute('role') === 'menu'
              ? parseFloat(this.style.top) || 0
              : box.top;
          const height =
            this.getAttribute('role') === 'menu'
              ? PANEL_HEIGHT
              : box.bottom - box.top;
          return {
            top,
            bottom: top + height,
            height,
            left: 20,
            right: 220,
            width: 200,
            x: 20,
            y: top,
            toJSON: () => undefined,
          };
        });
    const panelTop = () => parseFloat((panel() as HTMLElement).style.top);

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('opens below the post when the list fits there', async () => {
      layout({ top: 100, bottom: 144 });
      await mount();
      await click(trigger());

      expect(panelTop()).toBe(148);
    });

    it('opens above a post near the bottom of the screen, clear of it', async () => {
      const bottom = window.innerHeight - 20;
      layout({ top: bottom - 44, bottom });
      await mount();
      await click(trigger());

      expect(panelTop() + PANEL_HEIGHT).toBe(bottom - 44 - 4);
    });

    it('opens a held menu above a month chip near the bottom of the screen', async () => {
      const bottom = window.innerHeight - 20;
      layout({ top: bottom - 44, bottom });
      const menu = createRef<PostActionsMenuHandle>();
      host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      mounted.push(root);
      await act(async () => {
        root.render(
          <PostActionsMenu
            ref={menu}
            held
            actions={actions()}
            label="Post actions"
          />
        );
      });

      act(() => menu.current!.open());

      expect(panelTop() + PANEL_HEIGHT).toBe(bottom - 44 - 4);
    });
  });

  // The card's strip is the button, as wide as the card, and its dots sit at
  // its end: in the list view and the search dialog a list hung from the
  // strip's start opened a screen away from them.
  describe('placed beside the dots', () => {
    const PANEL_WIDTH = 170;
    const layout = (box: { left: number; right: number }) =>
      jest
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockImplementation(function (this: HTMLElement) {
          const menu = this.getAttribute('role') === 'menu';
          const left = menu ? parseFloat(this.style.left) || 0 : box.left;
          const width = menu ? PANEL_WIDTH : box.right - box.left;
          const top = menu ? parseFloat(this.style.top) || 0 : 100;
          const height = menu ? 150 : 24;
          return {
            left,
            right: left + width,
            width,
            top,
            bottom: top + height,
            height,
            x: left,
            y: top,
            toJSON: () => undefined,
          };
        });
    const panelLeft = () => parseFloat((panel() as HTMLElement).style.left);

    afterEach(() => {
      jest.restoreAllMocks();
      document.documentElement.style.direction = '';
    });

    it("ends where a wide card's strip ends", async () => {
      layout({ left: 100, right: 900 });
      await mount();
      await click(trigger());

      expect(panelLeft() + PANEL_WIDTH).toBe(900);
    });

    it('starts where it starts in Arabic, the dots on the left', async () => {
      document.documentElement.style.direction = 'rtl';
      layout({ left: 100, right: 900 });
      await mount();
      await click(trigger());

      expect(panelLeft()).toBe(100);
    });

    it('stays on the screen from a narrow card at its edge', async () => {
      layout({ left: 12, right: 70 });
      await mount();
      await click(trigger());

      expect(panelLeft()).toBe(10);
    });

    it('hangs from the start of a button of its own, as before', async () => {
      layout({ left: 100, right: 132 });
      await mount(actions(), <i />);
      await click(trigger());

      expect(panelLeft()).toBe(100);
    });

    it('hangs from the start of a month chip, as before', async () => {
      layout({ left: 300, right: 340 });
      const menu = await mountHeld();
      act(() => menu.current!.open());

      expect(panelLeft()).toBe(300);
    });
  });
});
