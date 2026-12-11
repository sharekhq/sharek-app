import { DiscordProvider } from './discord.provider';
import { BadBody } from '@gitroom/nestjs-libraries/integrations/social.abstract';

describe('DiscordProvider.handleErrors, a refused bot token', () => {
  // What Discord answers every call made with a revoked or stale bot token.
  const unauthorized = JSON.stringify({
    message: '401: Unauthorized',
    code: 0,
  });

  // The calendar shows curated bad_body messages (PostsRepository.curatedError),
  // so the customer reads this text, and the token is the app's, not theirs.
  it('fails the post with a message that names Sharek', () => {
    const refusal = new DiscordProvider().handleErrors(unauthorized);

    expect(refusal?.type).toBe('bad-body');
    expect(refusal?.value).toContain('Sharek');
    expect(refusal?.value).not.toMatch(/postiz/i);
  });
});

// The bot token is the app's and sees every server it joined, so a channel id
// that is not in the customer's connected server must never get a message.
describe('DiscordProvider, a channel outside the connected server', () => {
  const send = jest.fn();
  const provider = new DiscordProvider() as any;

  beforeEach(() => {
    send.mockReset().mockResolvedValue({ id: 'message-1' });
    provider.sendMessageWithMedia = send;
    provider.channels = jest
      .fn()
      .mockResolvedValue([{ id: 'own-channel', name: 'general' }]);
  });

  const details = (channel: string) => [
    { id: 'post-1', message: 'hello', media: [], settings: { channel } },
  ];

  it('refuses a post to it and sends nothing', async () => {
    await expect(
      provider.post('guild-1', 'token', details('other-guild-channel'))
    ).rejects.toBeInstanceOf(BadBody);

    expect(provider.channels).toHaveBeenCalledWith('', {}, 'guild-1');
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses a comment to it and sends nothing', async () => {
    await expect(
      provider.comment(
        'guild-1',
        'message-1',
        'thread-1',
        'token',
        details('other-guild-channel'),
        {} as any
      )
    ).rejects.toBeInstanceOf(BadBody);

    expect(send).not.toHaveBeenCalled();
  });

  it('still posts to a channel of the connected server', async () => {
    const [result] = await provider.post(
      'guild-1',
      'token',
      details('own-channel')
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(result.postId).toBe('message-1');
  });
});
