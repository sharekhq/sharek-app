import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import TelegramBot from 'node-telegram-bot-api';
import { TelegramProvider } from './telegram.provider';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { BadBody } from '@gitroom/nestjs-libraries/integrations/social.abstract';

// node-telegram-bot-api uploads any existing local path it is handed, so a
// media path that is not a URL must be a file of the upload directory.
describe('TelegramProvider, the media it hands to the bot', () => {
  const uploadDirectory = process.env.UPLOAD_DIRECTORY;
  let uploads: string;

  beforeAll(() => {
    uploads = mkdtempSync(join(tmpdir(), 'sharek-telegram-'));
    process.env.UPLOAD_DIRECTORY = uploads;
  });

  afterAll(() => {
    rmSync(uploads, { recursive: true, force: true });
    if (uploadDirectory === undefined) {
      delete process.env.UPLOAD_DIRECTORY;
    } else {
      process.env.UPLOAD_DIRECTORY = uploadDirectory;
    }
  });

  // processMedia is private
  const media = (path: string) =>
    (new TelegramProvider() as any).processMedia([{ type: 'image', path }]);

  it('refuses a local file outside the upload directory', () => {
    expect(() => media('/etc/passwd')).toThrow(BadBody);
  });

  it('hands over a file inside it', () => {
    expect(media(join(uploads, 'a.png'))[0].media).toBe(join(uploads, 'a.png'));
  });

  it('hands over a URL as it is', () => {
    expect(media('https://media.example/a.png')[0].media).toBe(
      'https://media.example/a.png'
    );
  });
});

// The chat to connect is the one the server paired with the word, never one
// the browser names, and a word pairs a chat once.
describe('TelegramProvider.authenticate, the chat it connects', () => {
  const pairs = new Map<string, string>();
  const getChat = jest.fn();

  beforeEach(() => {
    pairs.clear();
    getChat.mockReset().mockResolvedValue({ id: -100, title: 'Team' });
    jest
      .spyOn(ioRedis, 'get')
      .mockImplementation(async (key: any) => pairs.get(key) ?? null);
    jest
      .spyOn(ioRedis, 'del')
      .mockImplementation((async (key: any) =>
        Number(pairs.delete(key))) as any);
    jest.spyOn(TelegramBot.prototype, 'getChat').mockImplementation(getChat);
  });

  afterEach(() => jest.restoreAllMocks());

  const connect = (code: string, codeVerifier: string) =>
    new TelegramProvider().authenticate({ code, codeVerifier });

  it('refuses a chat id the server never paired and asks Telegram nothing', async () => {
    expect(await connect('-999', 'word')).toBe('No chat found');
    expect(getChat).not.toHaveBeenCalled();
  });

  it('connects the paired chat, whatever code the browser sent', async () => {
    pairs.set('telegramPair:word', '-100');

    const result: any = await connect('-999', 'word');

    expect(getChat).toHaveBeenCalledWith('-100');
    expect(result.accessToken).toBe('-100');
  });

  it('works once for a word', async () => {
    pairs.set('telegramPair:word', '-100');

    await connect('-100', 'word');

    expect(await connect('-100', 'word')).toBe('No chat found');
    expect(getChat).toHaveBeenCalledTimes(1);
  });
});
