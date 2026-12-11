import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { LocalStorage } from './local.storage';

// removeFile takes a stored media name or path, so it may only ever delete a
// file inside the upload directory.
describe('LocalStorage.removeFile', () => {
  const frontendUrl = process.env.FRONTEND_URL;
  let root: string;
  let uploads: string;

  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://dash.example';
    root = mkdtempSync(join(tmpdir(), 'sharek-storage-'));
    uploads = join(root, 'uploads');
    mkdirSync(join(uploads, '2026'), { recursive: true });
    writeFileSync(join(uploads, '2026', 'a.png'), 'a');
    writeFileSync(join(root, 'outside.txt'), 'outside');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    if (frontendUrl === undefined) {
      delete process.env.FRONTEND_URL;
    } else {
      process.env.FRONTEND_URL = frontendUrl;
    }
  });

  it.each([
    ['a path outside it', () => join(root, 'outside.txt')],
    ['a path that climbs out of it', () => `${uploads}/../outside.txt`],
    [
      'a public URL that climbs out of it',
      () => 'https://dash.example/uploads/../outside.txt',
    ],
  ])('refuses %s and deletes nothing', async (_label, path) => {
    await expect(new LocalStorage(uploads).removeFile(path())).rejects.toThrow(
      'Unsafe file path'
    );
    expect(existsSync(join(root, 'outside.txt'))).toBe(true);
  });

  it.each([
    ['its path', () => join(uploads, '2026', 'a.png')],
    ['its public URL', () => 'https://dash.example/uploads/2026/a.png'],
  ])('deletes a file inside it by %s', async (_label, path) => {
    await new LocalStorage(uploads).removeFile(path());

    expect(existsSync(join(uploads, '2026', 'a.png'))).toBe(false);
  });
});

// A self-hosted server's own disk has no resizing service, so a Media library
// tile loads the file itself.
describe('LocalStorage.tileImage', () => {
  it.each([
    ['an image by its public URL', 'image', 'https://app.test/uploads/a.png'],
    ['a video by its public URL', 'video', 'https://app.test/uploads/a.mp4'],
    ['an image by its disk path', 'image', '/srv/uploads/2026/a.png'],
    ['a video by its disk path', 'video', '/srv/uploads/2026/a.mp4'],
  ] as const)('answers the path itself for %s', (_label, kind, path) => {
    expect(new LocalStorage('/srv/uploads').tileImage(path, kind)).toBe(path);
  });
});

// /public/stream fetches only a file the server itself holds, so a host that
// merely starts with the app's address is not the app.
describe('LocalStorage.isStoredUrl', () => {
  const frontendUrl = process.env.FRONTEND_URL;

  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://app.sharek.app';
  });

  afterEach(() => {
    if (frontendUrl === undefined) {
      delete process.env.FRONTEND_URL;
    } else {
      process.env.FRONTEND_URL = frontendUrl;
    }
  });

  it('accepts a file under the uploads path of the app', () => {
    expect(
      new LocalStorage('/srv/uploads').isStoredUrl(
        'https://app.sharek.app/uploads/a.mp4'
      )
    ).toBe(true);
  });

  it.each([
    ['a look-alike host', 'https://app.sharek.app.evil.com/uploads/a.mp4'],
    ['a path outside the uploads', 'https://app.sharek.app/other/a.mp4'],
    ['another origin', 'https://evil.com/https://app.sharek.app/uploads/a.mp4'],
  ])('refuses %s', (_label, url) => {
    expect(new LocalStorage('/srv/uploads').isStoredUrl(url)).toBe(false);
  });

  it('refuses everything while the app address is not set', () => {
    delete process.env.FRONTEND_URL;

    expect(new LocalStorage('/srv/uploads').isStoredUrl('/uploads/a.mp4')).toBe(
      false
    );
  });
});
