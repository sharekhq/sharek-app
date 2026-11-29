// Guards the strings of a post saved for several channels (the delete dialog
// of the composer, and Open Post's three messages). Upstream's channel
// checklist replaced the "only from <channel>" buttons, so the glued prefixes
// and Sharek's two sentence keys that stood in for them are read by nothing.
import * as fs from 'fs';
import * as path from 'path';
import { languages } from '@gitroom/react/translation/i18n.config';

const LOCALES_DIR = path.join(
  __dirname,
  '../../../react-shared-libraries/src/translation/locales'
);

const readLocale = (lng: string) =>
  JSON.parse(
    fs.readFileSync(path.join(LOCALES_DIR, lng, 'translation.json'), 'utf8')
  );

const KEYS = [
  'post_link_not_ready',
  'post_has_no_public_link',
  'post_link_reconnect_channel',
  'are_you_sure_you_want_to_delete_post',
  'delete_post_choose_channels',
  'delete_published_post_note',
  'delete_this_published_post_note',
];

// Upstream's glue and its concatenated "Delete Selected", and Sharek's two
// sentence keys that replaced the glue: read by nothing after the checklist.
// The phone composer's own texts came in with spec 044 (D-13).
// `done` is the trunk's own key, so it stays.
const ABSENT = [
  'delete_only_from',
  'only_channel',
  'delete_selected',
  'delete_only_from_named',
  'only_channel_named',
];

describe('linked post locale keys', () => {
  const locales = Object.fromEntries(
    languages.map((lng) => [lng, readLocale(lng)])
  );

  it.each(KEYS)('has %s in en and ar, translated', (key) => {
    expect(typeof locales.en[key]).toBe('string');
    expect(locales.en[key].length).toBeGreaterThan(0);
    expect(typeof locales.ar[key]).toBe('string');
    expect(locales.ar[key]).not.toBe(locales.en[key]);
  });

  it.each(ABSENT)('has no %s in en or ar', (key) => {
    expect(locales.en).not.toHaveProperty(key);
    expect(locales.ar).not.toHaveProperty(key);
  });
});
