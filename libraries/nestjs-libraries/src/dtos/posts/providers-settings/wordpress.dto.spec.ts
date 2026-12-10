import 'reflect-metadata';
import { validate } from 'class-validator';
import { WordpressDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/wordpress.dto';

const failedFields = async (type: string) =>
  (
    await validate(Object.assign(new WordpressDto(), { title: 'Hello', type }))
  ).map((error) => error.property);

describe('WordpressDto, the post type', () => {
  it.each(['post', 'page', 'my_type', 'my-type-2'])(
    'accepts the name %s',
    async (type) => {
      expect(await failedFields(type)).toEqual([]);
    }
  );

  it.each(['../../users', 'posts/1', 'posts?x=1', 'a b', 'posts#', ''])(
    'refuses path characters in "%s"',
    async (type) => {
      expect(await failedFields(type)).toContain('type');
    }
  );
});
