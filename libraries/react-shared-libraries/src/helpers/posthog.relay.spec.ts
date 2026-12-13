import * as fs from 'fs';
import * as path from 'path';

/**
 * The browser's PostHog traffic goes through /relay/ on our own address, so
 * ad blockers keep it. Only a fixed set of headers goes out (the browser's
 * cookies hold its login), and the upstream host is one of two PostHog hosts,
 * chosen by the map from the original request line.
 *
 * A failure here means a merge dropped or widened that route.
 */

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const config = fs.readFileSync(
  path.join(ROOT, 'var/docker/nginx.conf'),
  'utf8'
);

const location = config.match(/location \/relay\/ \{([^}]*)\}/);
const body = location?.[1] ?? '';
const map = config.match(/map \$request_uri \$ph_upstream \{([^}]*)\}/);
const entries = [...(map?.[1] ?? '').matchAll(/^\s*(~?\S+)\s+(\S+);/gm)].map(
  ([, pattern, host]) => ({ pattern, host })
);

// What nginx does with the map: the first matching regex, else the default
const upstreamFor = (uri: string) =>
  entries.find(
    ({ pattern }) =>
      pattern.startsWith('~') && new RegExp(pattern.slice(1)).test(uri)
  )?.host ?? entries.find(({ pattern }) => pattern === 'default')?.host;

const directories = (dir: string): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => [
      entry.name,
      ...directories(path.join(dir, entry.name)),
    ]);

describe('the PostHog relay in the container nginx', () => {
  it('has a location /relay/ block', () => {
    expect(location).not.toBeNull();
  });

  it('passes to the chosen host over TLS with request headers off', () => {
    expect(body).toMatch(/proxy_pass https:\/\/\$ph_upstream;/);
    expect(body).toMatch(/proxy_pass_request_headers off;/);
    expect(body).toMatch(/proxy_ssl_server_name on;/);
  });

  it('verifies the upstream certificate against the image CA bundle', () => {
    expect(body).toMatch(/proxy_ssl_verify on;/);
    expect(body).toMatch(
      /proxy_ssl_trusted_certificate \/etc\/ssl\/certs\/ca-certificates\.crt;/
    );
  });

  it('sends exactly Host, Content-Type, User-Agent and X-Forwarded-For', () => {
    const names = [...body.matchAll(/proxy_set_header (\S+)/g)].map(
      ([, name]) => name
    );
    expect([...names].sort()).toEqual(
      ['Content-Type', 'Host', 'User-Agent', 'X-Forwarded-For'].sort()
    );
  });

  it("takes the visitor's address from Cloudflare", () => {
    expect(body).toMatch(/proxy_set_header X-Forwarded-For \$http_cf_connecting_ip;/);
  });

  it('drops the cookie PostHog sets and resolves the host per request', () => {
    expect(body).toMatch(/proxy_hide_header Set-Cookie;/);
    expect(body).toMatch(/resolver \S+/);
  });

  describe('the upstream map', () => {
    it('exists, on $request_uri', () => {
      expect(map).not.toBeNull();
    });

    it.each([
      ['/relay/static/x.js', 'eu-assets.i.posthog.com'],
      ['/relay/array/k/config.js', 'eu-assets.i.posthog.com'],
      ['/relay/e/?ver=1', 'eu.i.posthog.com'],
      ['/relay/flags/?v=2', 'eu.i.posthog.com'],
    ])('sends %s to %s', (uri, host) => {
      expect(upstreamFor(uri)).toBe(host);
    });

    it('names only those two hosts', () => {
      expect([...new Set(entries.map(({ host }) => host))].sort()).toEqual([
        'eu-assets.i.posthog.com',
        'eu.i.posthog.com',
      ]);
    });

    it('is not on $uri, which the location has rewritten by then', () => {
      expect(config).not.toMatch(/map \$uri \$ph_upstream/);
    });
  });

  it('has no FR-015 word in the location path', () => {
    const line = config.match(/^\s*location \/relay\/ \{/m)?.[0] ?? '';
    expect(line).not.toBe('');
    expect(line).not.toMatch(/posthog|analytics|track|ingest/i);
  });

  it('leaves /relay free of a frontend route', () => {
    expect(directories(path.join(ROOT, 'apps/frontend/src/app'))).not.toContain(
      'relay'
    );
  });
});
