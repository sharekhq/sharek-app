// The repository's import pulls in Prisma; none of that code runs here, so the
// module is swapped for a shell (same pattern as media.service.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.repository',
  () => ({ WebhooksRepository: class {} })
);

import { NotFoundException } from '@nestjs/common';
import { WebhooksService } from './webhooks.service';

const body = {
  id: 'webhook-1',
  name: 'Hook',
  url: 'https://example.com',
  integrations: [],
} as any;

const makeService = (found: object | null) => {
  const repository = {
    getWebhook: jest.fn().mockResolvedValue(found),
    createWebhook: jest.fn().mockResolvedValue({ id: 'webhook-1' }),
  };
  return { service: new WebhooksService(repository as any), repository };
};

describe('WebhooksService.updateWebhook', () => {
  it('saves a webhook the organization has', async () => {
    const { service, repository } = makeService({ id: 'webhook-1' });

    await expect(service.updateWebhook('org-1', body)).resolves.toEqual({
      id: 'webhook-1',
    });
    expect(repository.getWebhook).toHaveBeenCalledWith('org-1', 'webhook-1');
    expect(repository.createWebhook).toHaveBeenCalledWith('org-1', body);
  });

  // The save is an upsert: an id it doesn't find would become a new webhook,
  // past the plan's limit
  it('refuses one it does not have, and creates nothing', async () => {
    const { service, repository } = makeService(null);

    await expect(service.updateWebhook('org-1', body)).rejects.toBeInstanceOf(
      NotFoundException
    );
    expect(repository.createWebhook).not.toHaveBeenCalled();
  });
});
