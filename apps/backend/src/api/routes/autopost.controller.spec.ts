// The controller's imports pull in Prisma and the social providers; none of
// that code runs here, so the modules are swapped for shells (same pattern as
// webhooks.controller.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/autopost/autopost.service',
  () => ({ AutopostService: class {} })
);
jest.mock(
  '@gitroom/backend/services/auth/permissions/permissions.service',
  () => ({ PermissionsService: class {} })
);

import { AutopostController } from './autopost.controller';
import {
  AuthorizationActions,
  Sections,
  SubscriptionException,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { CHECK_POLICIES_KEY } from '@gitroom/backend/services/auth/permissions/permissions.ability';

type Deps = ConstructorParameters<typeof AutopostController>;

// GHSA-j392-hwq8-rhvc: the Settings menu hides Auto Post on a plan without it,
// so the routes themselves have to ask for it.
describe('AutopostController, a plan without Auto Post', () => {
  const org = { id: 'org-1', createdAt: new Date() } as any;
  const policies = (method: 'createAutopost' | 'updateAutopost') =>
    Reflect.getMetadata(
      CHECK_POLICIES_KEY,
      AutopostController.prototype[method]
    );
  const makeController = (included: boolean) => {
    const changeActive = jest.fn().mockResolvedValue({ id: 'feed-1' });
    const controller = new AutopostController(
      { changeActive } as unknown as Deps[0],
      {
        check: jest.fn().mockResolvedValue({ can: () => included }),
      } as unknown as Deps[1]
    );
    return { controller, changeActive };
  };

  it('asks for Auto Post to create or change a feed', () => {
    expect(policies('createAutopost')).toEqual([
      [AuthorizationActions.Create, Sections.WEBHOOKS],
      [AuthorizationActions.Create, Sections.AUTO_POST],
    ]);
    expect(policies('updateAutopost')).toEqual([
      [AuthorizationActions.Update, Sections.AUTO_POST],
    ]);
  });

  it('refuses to turn a feed on', async () => {
    const { controller, changeActive } = makeController(false);

    await expect(controller.changeActive(org, 'feed-1', true)).rejects.toThrow(
      SubscriptionException
    );
    expect(changeActive).not.toHaveBeenCalled();
  });

  // A feed left over from a bigger plan can always be stopped.
  it('still turns a feed off', async () => {
    const { controller, changeActive } = makeController(false);

    await controller.changeActive(org, 'feed-1', false);

    expect(changeActive).toHaveBeenCalledWith('org-1', 'feed-1', false);
  });

  it('turns a feed on when the plan includes it', async () => {
    const { controller, changeActive } = makeController(true);

    await controller.changeActive(org, 'feed-1', true);

    expect(changeActive).toHaveBeenCalledWith('org-1', 'feed-1', true);
  });
});
