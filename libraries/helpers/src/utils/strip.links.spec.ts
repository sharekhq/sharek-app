// A link keeps its address through publishing: the punctuation of the sentence
// around it (a full stop, a comma, the Arabic comma and question mark) is never
// part of the address, and what belongs to the address (&, parentheses, an
// Arabic path) is never cut off.
import { hasLinks, stripLinks, urlRegex } from './strip.links';

const addressOf = (text: string) => text.match(urlRegex());

describe('urlRegex — the address of a link', () => {
  it.each([
    ['https://a.com/x?a=1&b=2', 'https://a.com/x?a=1&b=2'],
    ['https://a.com/x?a=1&amp;b=2', 'https://a.com/x?a=1&amp;b=2'],
    [
      'https://en.wikipedia.org/wiki/Foo_(bar)',
      'https://en.wikipedia.org/wiki/Foo_(bar)',
    ],
    ['https://a.com/ويكي/صفحة', 'https://a.com/ويكي/صفحة'],
    ['bit.ly/abc', 'bit.ly/abc'],
  ])('keeps %s whole', (address, expected) => {
    expect(addressOf(`see ${address} now`)).toEqual([expected]);
  });

  it.each([
    ['a full stop', '.'],
    ['a comma', ','],
    ['the Arabic comma', '،'],
    ['the Arabic question mark', '؟'],
    ['the Arabic semicolon', '؛'],
  ])('leaves %s after the address out of it', (_name, mark) => {
    expect(addressOf(`https://a.com/x${mark}`)).toEqual(['https://a.com/x']);
    expect(addressOf(`https://a.com/ويكي${mark}`)).toEqual([
      'https://a.com/ويكي',
    ]);
    expect(addressOf(`bit.ly/abc${mark}`)).toEqual(['bit.ly/abc']);
  });

  it('leaves the closing parenthesis of the sentence out of it', () => {
    expect(addressOf('(see https://a.com/x)')).toEqual(['https://a.com/x']);
  });
});

describe('hasLinks and stripLinks', () => {
  it('sees a link followed by the Arabic question mark', () => {
    expect(hasLinks('هل زرت https://a.com/x؟')).toBe(true);
  });

  it('takes the whole address out, an Arabic path included', () => {
    expect(stripLinks('زوروا https://a.com/ويكي/صفحة،')).not.toMatch(
      /a\.com|ويكي|صفحة/
    );
  });

  it('takes a full stop after the address with it', () => {
    expect(stripLinks('Visit https://a.com/x?a=1&b=2.')).toBe('Visit');
  });
});
