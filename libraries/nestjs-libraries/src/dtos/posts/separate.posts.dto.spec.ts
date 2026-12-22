// What the backend's global ValidationPipe({ transform: true }) runs on POST /posts/separate-posts' body.
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SeparatePostsDto } from './separate.posts.dto';

const failures = async (body: object) =>
  (await validate(plainToInstance(SeparatePostsDto, body))).map(
    (error) => error.property
  );

describe('SeparatePostsDto', () => {
  it('accepts what the composer sends', async () => {
    expect(await failures({ content: '<p>عرض</p>', len: 280 })).toEqual([]);
  });

  it.each([0, -1, 1.5, 'x', undefined])(
    'refuses the length %p',
    async (len) => {
      expect(await failures({ content: 'text', len })).toEqual(['len']);
    }
  );

  it('refuses a content that is not text', async () => {
    expect(await failures({ content: { a: 1 }, len: 280 })).toEqual([
      'content',
    ]);
  });
});
