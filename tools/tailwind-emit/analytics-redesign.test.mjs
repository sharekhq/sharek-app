// 072 — the Analytics page and the post statistics window, upstream's layout in
// Sharek's look. A variant or an arbitrary value that Tailwind can't use emits
// nothing and the page just doesn't change, so every class these files write is
// compiled with the project's own config (see emit.mjs) and has to come out.
// Upstream's purple, its own green and red and its pinks stay out.
//
// Run with: node --test 'tools/tailwind-emit/*.test.mjs'
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as sass from 'sass';

import { emit } from './emit.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = join(ROOT, 'apps/frontend/src');
const ANALYTICS = join(SRC, 'components/platform-analytics');

const FILES = [
  'analytics.metric.tsx',
  'analytics.chart.tsx',
  'analytics.breakdowns.tsx',
  'analytics.top.posts.tsx',
  'render.analytics.tsx',
  'platform.analytics.tsx',
]
  .map((file) => join(ANALYTICS, file))
  .concat(join(SRC, 'components/launches/statistics.tsx'));

// The class names a file writes: the words of its quoted strings that carry a
// variant, an arbitrary value or a colour. Keys, texts and addresses don't.
const classNames = (file) => [
  ...new Set(
    [...readFileSync(file, 'utf8').matchAll(/(["'`])((?:(?!\1)[^\\])*)\1/g)]
      .flatMap(([, , text]) => text.split(/\s+/))
      .filter((word) =>
        /^(?:[a-z-]+(?:\[[^\]]+\])?:)*!?-?[a-z]+(?:-[a-zA-Z0-9/.]+)*(?:-\[[^\]]+\])?$/.test(
          word
        )
      )
      .filter(
        (word) =>
          /\[|^(?:mobile|coarse|hover|focus-visible):/.test(word) ||
          /^(?:bg|text|border|ring)-[a-z]+[A-Z0-9]?/.test(word)
      )
  ),
];

// Tailwind writes a comma inside brackets as its code point, `\2c `
const escape = (name) =>
  name
    .replace(/[^\w,-]/g, (c) => `\\${c}`)
    .replace(/,/g, '\\2c ');

describe('the classes are emitted', () => {
  for (const file of FILES) {
    test(file.slice(SRC.length + 1), async () => {
      const names = classNames(file);
      assert.ok(names.length > 5, `only ${names.length} class names found`);
      const css = await emit(names);
      const missing = names.filter((name) => !css.includes(`.${escape(name)}`));
      assert.deepEqual(missing, []);
    });
  }
});

describe('the colours', () => {
  test("the split's parts take Sharek's hues in both themes", () => {
    const { css } = sass.compile(join(SRC, 'app/colors.scss'));
    const blocks = [
      ...css.matchAll(/(\.dark|\.light)[^{]*\{([^}]*)\}/g),
    ].filter(([, , body]) => body.includes('--new-chart-1'));
    assert.deepEqual(blocks.map(([, theme]) => theme).sort(), [
      '.dark',
      '.light',
    ]);
    for (const [, , body] of blocks) {
      assert.deepEqual(
        [...body.matchAll(/--new-chart-(\d): ([^;]+);/g)].map(
          ([, slot, value]) => `${slot} ${value}`
        ),
        [
          '1 var(--cat-fayrouz)',
          '2 var(--cat-saffron)',
          '3 var(--cat-lapis)',
          '4 var(--cat-palm)',
          '5 var(--cat-mulberry)',
          '6 var(--cat-pomegranate)',
        ]
      );
    }
  });

  // Comment automations are switched off and keep upstream's look, and the
  // self-hosted consent page is never shown on sharek.app
  const OFF = /\/automations\/|automation\.select|self\.hosted\.component/;
  test("no file carries upstream's purple, green, red or pink", () => {
    const found = readdirSync(SRC, { recursive: true })
      .filter((file) => /\.(tsx?|scss)$/.test(file) && !/\.spec\./.test(file))
      .filter((file) => !OFF.test(`/${file}`))
      .filter((file) =>
        /#(612bd3|32d583|f97066|e24d8b|ee7fac)/i.test(
          readFileSync(join(SRC, file), 'utf8')
        )
      );
    assert.deepEqual(found, []);
  });
});
