import { ModuleRef } from '@nestjs/core';
import { PixelProviderManager } from './pixel.provider.manager';
import { FacebookPixelProvider } from './providers/facebook.pixel.provider';
import { LinkedInPixelProvider } from './providers/linkedin.pixel.provider';
import { XPixelProvider } from './providers/x.pixel.provider';

const pixelEnv = [
  'FACEBOOK_PIXEL_ACCESS_TOKEN',
  'NEXT_PUBLIC_FACEBOOK_PIXEL',
  'X_PIXEL_ACCESS_TOKEN',
  'NEXT_PUBLIC_X_PIXEL',
  'LINKEDIN_PIXEL_ACCESS_TOKEN',
  'NEXT_PUBLIC_LINKEDIN_PIXEL',
];

const managerWithAllProviders = () => {
  const providers = new Map<any, any>([
    [FacebookPixelProvider, new FacebookPixelProvider()],
    [LinkedInPixelProvider, new LinkedInPixelProvider()],
    [XPixelProvider, new XPixelProvider()],
  ]);

  return new PixelProviderManager({
    get: (target: any) => providers.get(target),
  } as unknown as ModuleRef);
};

// Advertising pixels stay off until their ids and tokens are set: a visitor
// is then sent to no ad network and the server calls none.
describe('PixelProviderManager', () => {
  const saved = Object.fromEntries(pixelEnv.map((k) => [k, process.env[k]]));

  afterEach(() => {
    pixelEnv.forEach((k) =>
      saved[k] === undefined
        ? delete process.env[k]
        : (process.env[k] = saved[k])
    );
  });

  it('has no active pixel with the settings unset', () => {
    pixelEnv.forEach((k) => delete process.env[k]);

    expect(managerWithAllProviders().getProviders()).toEqual([]);
  });

  it('activates a pixel only when both its id and its token are set', () => {
    pixelEnv.forEach((k) => delete process.env[k]);
    process.env.NEXT_PUBLIC_X_PIXEL = 'o1234';

    expect(managerWithAllProviders().getProviders()).toEqual([]);

    process.env.X_PIXEL_ACCESS_TOKEN = 'token';

    expect(
      managerWithAllProviders()
        .getProviders()
        .map((p) => p.name)
    ).toEqual(['x']);
  });
});
