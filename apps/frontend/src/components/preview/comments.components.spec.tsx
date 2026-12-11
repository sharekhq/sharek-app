import { act } from 'react';
import { createRoot } from 'react-dom/client';

const mockFetch = jest.fn();
const mockOpenModal = jest.fn();
let mockUser: { id: string; orgId: string } | undefined;

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: jest.fn() }),
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => mockFetch,
}));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ openModal: mockOpenModal }),
}));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => mockUser,
}));
jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({}),
}));
jest.mock(
  '@gitroom/frontend/components/preview/preview.comments.context',
  () => ({
    usePreviewComments: () => ({
      previewId: 'post-1',
      organizationId: 'org-1',
      postIds: ['post-1'],
      comments: [],
      isLoading: false,
      pending: null,
      setPending: jest.fn(),
      mutate: jest.fn(),
    }),
  })
);

import { CommentsComponents } from '@gitroom/frontend/components/preview/comments.components';

let unmount: () => void;

const send = async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  unmount = () => root.unmount();
  await act(async () => {
    root.render(<CommentsComponents previewId="post-1" />);
  });

  const field = host.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(field),
      'value'
    )!.set!.call(field, 'Nice');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) });
});
afterEach(() => {
  act(() => unmount());
  document.body.innerHTML = '';
});

// Only a member of the post's organization comments as themselves. Anyone else
// who is signed in to Sharek is a reviewer like every other: the server refuses
// their account on this post, so they give a name.
describe('a comment on the review page', () => {
  it("goes out as the account of the organization's member", async () => {
    mockUser = { id: 'user-1', orgId: 'org-1' };
    await send();

    expect(mockOpenModal).not.toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalledWith(
      '/posts/post-1/comments',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it.each([
    ['a user of another organization', { id: 'user-2', orgId: 'org-2' }],
    ['a visitor who is not signed in', undefined],
  ])('asks %s for a name first', async (_name, user) => {
    mockUser = user;
    await send();

    expect(mockOpenModal).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Your name' })
    );
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
