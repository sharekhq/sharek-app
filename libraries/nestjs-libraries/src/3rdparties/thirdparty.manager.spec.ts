// The manager's service reaches Prisma at import; only the method check is
// under test.
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/third-party/third-party.service',
  () => ({ ThirdPartyService: class {} })
);

import { ThirdPartyAbstract } from '@gitroom/nestjs-libraries/3rdparties/thirdparty.interface';
import { ThirdPartyManager } from '@gitroom/nestjs-libraries/3rdparties/thirdparty.manager';
import { DashboardFunction } from '@gitroom/nestjs-libraries/integrations/dashboard.function.decorator';

class ExampleThirdParty {
  @DashboardFunction()
  listAvatars() {
    return [];
  }

  // runs with the decrypted API key as its first argument
  deleteEverything() {
    return 'deleted';
  }
}

// POST /third-party/function names a method and runs it with the decrypted API
// key, so a method the dashboard doesn't use must not answer to its name.
describe('ThirdPartyManager.isDashboardCallable', () => {
  const manager = new ThirdPartyManager(
    {} as ConstructorParameters<typeof ThirdPartyManager>[0],
    {} as ConstructorParameters<typeof ThirdPartyManager>[1]
  );
  const instance = new ExampleThirdParty() as unknown as ThirdPartyAbstract;

  it('runs a method marked for the dashboard', () => {
    expect(manager.isDashboardCallable(instance, 'listAvatars')).toBe(true);
  });

  it.each(['deleteEverything', 'constructor', 'noSuchMethod'])(
    'does not run %s',
    (methodName) => {
      expect(manager.isDashboardCallable(instance, methodName)).toBe(false);
    }
  );
});
