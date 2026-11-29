import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { BrandChannel } from '@gitroom/frontend/components/brands/brand.channels';
import { Channel } from '@gitroom/frontend/components/launches/channel.panel';

// The picture is the channel panel's: shown here with what it was handed.
jest.mock('@gitroom/frontend/components/launches/channel.panel', () => ({
  FOCUS_RING: '',
  ChannelPicture: ({
    className,
    inactive,
  }: {
    className?: string;
    inactive?: boolean;
  }) => (
    <span
      data-picture=""
      data-inactive={String(!!inactive)}
      className={className}
    />
  ),
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/react/form/button', () => ({ Button: () => null }));
jest.mock('@gitroom/frontend/components/launches/tags.component', () => ({
  Check: () => null,
}));

const youtube = (disabled: boolean) =>
  ({
    id: 'yt1',
    internalId: 'yt1',
    name: 'Sharek on YouTube',
    identifier: 'youtube',
    picture: null,
    type: 'social',
    disabled,
  } as unknown as Channel);

const picture = (channel: Channel) => {
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<BrandChannel channel={channel} />));
  const node = host.querySelector('[data-picture]')!;
  const result = {
    inactive: node.getAttribute('data-inactive'),
    className: node.getAttribute('class') || '',
  };
  act(() => root.unmount());
  return result;
};

// A brand mark is never dimmed by a filter: a disabled channel dims its
// picture and takes the mark's inactive version, as the channel panel does.
describe('a channel on a brand page', () => {
  it('gives a disabled channel the inactive mark beside its dimmed picture', () => {
    expect(picture(youtube(true))).toEqual({
      inactive: 'true',
      className: 'opacity-50',
    });
  });

  it('keeps the full mark for a channel in use', () => {
    expect(picture(youtube(false))).toEqual({
      inactive: 'false',
      className: '',
    });
  });
});
