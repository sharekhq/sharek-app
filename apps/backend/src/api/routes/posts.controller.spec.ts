// The controller's imports pull in Prisma, the social providers and the post
// generator's graph; none of that code runs here, so the modules are swapped
// for shells (same pattern as users.controller.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/posts/posts.service',
  () => ({ PostsService: class {} })
);
jest.mock('@gitroom/nestjs-libraries/agent/agent.graph.service', () => ({
  AgentGraphService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/short-linking/short.link.service', () => ({
  ShortLinkService: class {},
}));

import { CHECK_POLICIES_KEY } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { PostsController } from './posts.controller';

type Deps = ConstructorParameters<typeof PostsController>;

// A signed-in member comments in their own organization: the service refuses a
// post of another one, when it knows which organization asks.
describe('PostsController.createComment', () => {
  it("hands over the caller's organization with the comment", async () => {
    const createPublicComment = jest.fn().mockResolvedValue({ id: 'c-1' });
    const body = { content: 'Nice' };

    await new PostsController(
      { createPublicComment } as unknown as Deps[0],
      {} as Deps[1],
      {} as Deps[2]
    ).createComment(
      { id: 'org-1' } as any,
      { id: 'user-1' } as any,
      'post-1',
      body,
      '127.0.0.1'
    );

    expect(createPublicComment).toHaveBeenCalledWith(
      'post-1',
      body,
      'user-1',
      '127.0.0.1',
      'org-1'
    );
  });
});

// It asks the AI model, so the plan has to include AI.
describe('PostsController.separatePosts', () => {
  it('is for plans with AI', () => {
    expect(
      Reflect.getMetadata(
        CHECK_POLICIES_KEY,
        PostsController.prototype.separatePosts
      )
    ).toEqual([[AuthorizationActions.Create, Sections.AI]]);
  });
});
