import * as fs from 'fs';
import * as path from 'path';

/**
 * startMcp builds every connection at boot, so the wiring of the ChatGPT and
 * Claude ones is pinned from the source: /mcp-oauth-chatgpt and
 * /mcp-oauth-claude each get their own server, built from ConnectorToolsService
 * for that connection and one widget resource map, with no agent and no
 * self-hosted relay, while the other OAuth paths keep the servers they had
 * (as at b80ec8112).
 */

const source = fs.readFileSync(
  path.join(__dirname, '..', 'start.mcp.ts'),
  'utf8'
);

const entry = (mcpPath: string) =>
  source.match(new RegExp(`^\\s*'${mcpPath}': \\{.*\\},?$`, 'm'))?.[0].trim();

// The body of the `const name = new MCPServer({ ... });` statement
const serverBody = (name: string) =>
  source.match(
    new RegExp(`const ${name} = new MCPServer\\(\\{([\\s\\S]*?)\\}\\);`)
  )?.[1];

describe('the ChatGPT connection wiring in start.mcp.ts', () => {
  const chatgptEntry = entry('/mcp-oauth-chatgpt')!;
  const serverName = chatgptEntry?.match(/mcpServer: (\w+)/)?.[1];

  it('answers /mcp-oauth-chatgpt with its own server and no self-hosted relay', () => {
    expect(chatgptEntry).toBeDefined();
    expect(serverName).toBeDefined();
    expect(serverName).not.toBe('oauthServer');
    expect(serverName).toMatch(/chatgpt/i);
    expect(chatgptEntry).not.toContain('selfHostedServer');
  });

  it('builds that server from the ChatGPT tools and the shared resources, without agents', () => {
    const body = serverBody(serverName!)!;

    expect(body).toBeDefined();
    expect(body).toContain('name: CONNECTOR_SERVER_NAME');
    expect(body).toContain(
      "tools: connectorToolsService.tools(tools, 'chatgpt')"
    );
    expect(body).toContain('appResources: connectorResources');
    expect(body).not.toContain('agents');
    expect(source).toContain('ConnectorToolsService');
  });

  it('leaves the other OAuth paths as they were', () => {
    expect(entry('/mcp-oauth')).toBe(
      "'/mcp-oauth': { middleware: createResourceMiddleware('/mcp-oauth', '/mcp-oauth-dynamic'), mcpServer: oauthServer, selfHostedServer },"
    );
    expect(entry('/mcp-oauth-dynamic')).toBe(
      "'/mcp-oauth-dynamic': { middleware: createResourceMiddleware('/mcp-oauth-dynamic', '/mcp-oauth-dynamic'), mcpServer: oauthServer, selfHostedServer },"
    );
  });
});

describe('the Claude connection wiring in start.mcp.ts', () => {
  const claudeEntry = entry('/mcp-oauth-claude')!;

  it('answers /mcp-oauth-claude with its own server and no self-hosted relay', () => {
    expect(claudeEntry).toBe(
      "'/mcp-oauth-claude': { middleware: createResourceMiddleware('/mcp-oauth-claude', '/mcp-oauth-dynamic'), mcpServer: claudeServer },"
    );
  });

  it('builds that server from the Claude tools and the shared resources, without agents', () => {
    const body = serverBody('claudeServer')!;

    expect(body).toBeDefined();
    expect(body).toContain('name: CONNECTOR_SERVER_NAME');
    expect(body).toContain(
      "tools: connectorToolsService.tools(tools, 'claude')"
    );
    expect(body).toContain('appResources: connectorResources');
    expect(body).not.toContain('agents');
  });

  it('builds the resources once for both connections', () => {
    expect(source).toContain(
      'const connectorResources = connectorToolsService.resources('
    );
    expect(source.match(/connectorToolsService\.resources\(/g)).toHaveLength(1);
  });

  it('keeps none of the old Claude filtering', () => {
    for (const name of [
      'claudeHiddenTools',
      'withoutClaudeHidden',
      'claudeAppResources',
      'claudeOauthServer',
      'claudeSelfHostedServer',
    ]) {
      expect(source).not.toContain(name);
    }
  });
});
