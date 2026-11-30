import { act, ReactElement } from 'react';
import { createRoot, Root } from 'react-dom/client';

// The post editor's emoji picker opens in the saved theme (spec 068, FR-006):
// light when none is saved or the value is unknown, dark only when the mode
// cookie says dark. The cookie is the real one, read through the real
// getCookie from happy-dom's document.cookie.
//
// The mocks are editor.flat.spec.tsx's; TipTap runs for real.
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => async () => new Response('[]'),
}));
jest.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: () => {} }),
}));
jest.mock('@copilotkit/react-core', () => ({
  useCopilotAction: () => {},
  useCopilotReadable: () => {},
}));
// the theme the picker was last rendered with
let mockPickerTheme: string | undefined;
jest.mock('emoji-picker-react', () => ({
  __esModule: true,
  default: (props: { theme?: string }) => {
    mockPickerTheme = props.theme;
    return null;
  },
  Theme: { DARK: 'dark', LIGHT: 'light', AUTO: 'auto' },
}));
jest.mock('@uppy/react', () => ({ Dashboard: () => null }));
jest.mock('@gitroom/frontend/components/media/new.uploader', () => ({
  useUppyUploader: () => ({ on: () => {}, off: () => {}, addFile: () => {} }),
}));
jest.mock('@gitroom/frontend/components/media/media.component', () => ({
  MultiMediaComponent: (props: {
    toolsClassName?: string;
    toolsStyle?: { bottom?: number; paddingBottom?: number };
    toolBar?: ReactElement;
    toolBarEnd?: ReactElement;
    place?: number;
  }) => (
    <div
      data-tools=""
      className={props.toolsClassName}
      data-bottom={props.toolsStyle?.bottom}
      data-pad={props.toolsStyle?.paddingBottom}
      data-place={props.place}
    >
      {props.toolBar}
      {props.toolBarEnd}
    </div>
  ),
}));
jest.mock('@gitroom/frontend/components/signature', () => ({
  SignatureBox: () => null,
}));
jest.mock(
  '@gitroom/frontend/components/launches/information.component',
  () => ({ InformationComponent: () => null })
);
// The writer's answer to Delete Post's confirmation: no, unless a case says.
const mockDialog = { confirmed: false };
jest.mock('@gitroom/react/helpers/delete.dialog', () => ({
  deleteDialog: async () => mockDialog.confirmed,
}));
// The composer's tabs, which the editor tells when it adds, deletes or moves
// a post.
const mockTabs = {
  postAdded: jest.fn(),
  postRemoved: jest.fn(),
  postMoved: jest.fn(),
};
jest.mock('@gitroom/frontend/components/new-launch/composer.tabs', () => ({
  useComposerTabs: () => mockTabs,
}));
jest.mock('react-dropzone', () => ({
  useDropzone: () => ({ getRootProps: () => ({}), isDragActive: false }),
}));
jest.mock('@gitroom/frontend/components/new-launch/mention.component', () => ({
  suggestion: () => ({ items: async () => [], render: () => ({}) }),
}));
jest.mock(
  '@gitroom/frontend/components/launches/helpers/use.existing.data',
  () => ({ useExistingData: () => ({}) })
);
jest.mock(
  '@gitroom/frontend/components/launches/general.preview.component',
  () => ({ GeneralPreviewComponent: () => null })
);
jest.mock('@gitroom/frontend/components/launches/internal.channels', () => ({
  InternalChannels: () => null,
}));

import { Editor } from '@gitroom/frontend/components/new-launch/editor';

const mounted: Root[] = [];

beforeAll(() => {
  const globals = globalThis as unknown as Record<string, unknown>;
  const dom = window as unknown as Record<string, unknown>;
  globals.MutationObserver = dom.MutationObserver;
  // the picker's theme is read from here today
  globals.localStorage = dom.localStorage;
});

beforeEach(() => {
  mockPickerTheme = undefined;
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  act(() => {
    mounted.splice(0).forEach((root) => root.unmount());
  });
  document.body.innerHTML = '';
  document.cookie = 'mode=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
});

const render = async (element: ReactElement) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(element);
  });
  return host;
};

const editor = (
  <Editor
    flat={false}
    active={true}
    totalPosts={1}
    num={0}
    value=""
    onChange={() => {}}
    setImages={() => {}}
    comments={true}
    selectedIntegration={[]}
    dummy={false}
    chars={{}}
  />
);

const openPicker = async (host: HTMLElement) => {
  await act(async () => {
    host
      .querySelector<HTMLElement>('[data-tooltip-content="Insert Emoji"]')!
      .click();
  });
};

describe('the post editor emoji picker theme', () => {
  it('opens light when no theme is saved', async () => {
    const host = await render(editor);
    await openPicker(host);

    expect(mockPickerTheme).toBe('light');
  });

  it('opens dark when dark is saved', async () => {
    document.cookie = 'mode=dark; path=/';
    const host = await render(editor);
    await openPicker(host);

    expect(mockPickerTheme).toBe('dark');
  });

  it('opens light when light is saved', async () => {
    document.cookie = 'mode=light; path=/';
    const host = await render(editor);
    await openPicker(host);

    expect(mockPickerTheme).toBe('light');
  });

  it('opens light for an unknown saved value', async () => {
    document.cookie = 'mode=sepia; path=/';
    const host = await render(editor);
    await openPicker(host);

    expect(mockPickerTheme).toBe('light');
  });

  it('follows a theme saved after the editor mounted, the next time it opens', async () => {
    const host = await render(editor);
    document.cookie = 'mode=dark; path=/';
    await openPicker(host);

    expect(mockPickerTheme).toBe('dark');
  });
});
