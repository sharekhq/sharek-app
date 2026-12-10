// What the backend's global ValidationPipe({ transform: true }) runs on GET /posts/search's query.
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SearchPostsDto } from './search.posts.dto';

const check = async (query: Record<string, unknown>) => {
  const dto = plainToInstance(SearchPostsDto, query);
  return {
    dto,
    failures: (await validate(dto)).map((error) => error.property),
  };
};

describe('SearchPostsDto', () => {
  it('accepts two letters, and Arabic ones', async () => {
    expect((await check({ keywords: 'ab' })).failures).toEqual([]);
    expect((await check({ keywords: 'عرض' })).failures).toEqual([]);
  });

  it('refuses fewer than two letters, spaces not counted', async () => {
    expect((await check({ keywords: 'a' })).failures).toEqual(['keywords']);
    expect((await check({ keywords: ' a ' })).failures).toEqual(['keywords']);
    expect((await check({})).failures).toEqual(['keywords']);
  });

  it('starts at 0 and takes the cursor from the query string', async () => {
    expect((await check({ keywords: 'ab' })).dto.cursor).toBe(0);
    expect((await check({ keywords: 'ab', cursor: '40' })).dto.cursor).toBe(40);
  });

  it('refuses a cursor below 0 or not a number', async () => {
    expect((await check({ keywords: 'ab', cursor: '-1' })).failures).toEqual([
      'cursor',
    ]);
    expect((await check({ keywords: 'ab', cursor: 'x' })).failures).toEqual([
      'cursor',
    ]);
  });

  it('takes the channel list as comma separated ids', async () => {
    const { dto, failures } = await check({
      keywords: 'ab',
      integrations: 'a1,b2',
    });

    expect(failures).toEqual([]);
    expect(dto.integrations).toEqual(['a1', 'b2']);
  });

  it('takes ISO dates and refuses other text', async () => {
    expect(
      (
        await check({
          keywords: 'ab',
          startDate: '2026-12-01T00:00:00.000Z',
          endDate: '2026-12-31',
        })
      ).failures
    ).toEqual([]);
    expect(
      (await check({ keywords: 'ab', startDate: 'tomorrow' })).failures
    ).toEqual(['startDate']);
  });
});
