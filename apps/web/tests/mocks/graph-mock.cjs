'use strict';
/**
 * Mock Microsoft Graph for the Playwright UI suite.
 *
 * The backend under test points TEAMS_TOKEN_URL / TEAMS_GRAPH_URL here, so
 * Teams provisioning exercises its real code path (token → create-or-adopt user
 * → assignLicense) without ever reaching Azure AD. Started by playwright.config
 * as a webServer; plain node, no dependencies.
 *
 * Routes
 *   POST /token                          → app-only access token
 *   GET  /v1.0/users/:upn                → 200 {id} if known, else 404
 *   POST /v1.0/users                     → 201 {id}, remembers the UPN
 *   POST /v1.0/users/:id/assignLicense   → 200
 * Control plane (test-only)
 *   GET  /__health                       → readiness probe for playwright
 *   POST /__fail   {"fail":true|false}   → make every write fail with 500,
 *                                          so a user can be driven to "failed"
 *   POST /__reset                        → forget the directory + fail mode
 *   GET  /__calls                        → {created:[…], licensed:[…]}
 */
const { createServer } = require('http');

const PORT = Number(process.env.E2E_UI_GRAPH_MOCK_PORT || 4311);

/** upn → aad object id */
const directory = new Map();
const created = [];
const licensed = [];
let failMode = false;
let seq = 0;

const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const url = req.url || '';
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const body = () => {
      try {
        return JSON.parse(raw || '{}');
      } catch {
        return {};
      }
    };

    // --- test control plane -------------------------------------------------
    if (url === '/__health') return send(200, { ok: true, failMode, users: directory.size });
    if (req.method === 'POST' && url === '/__fail') {
      failMode = Boolean(body().fail);
      return send(200, { failMode });
    }
    if (req.method === 'POST' && url === '/__reset') {
      directory.clear();
      created.length = 0;
      licensed.length = 0;
      failMode = false;
      return send(200, { ok: true });
    }
    if (url === '/__calls') return send(200, { created, licensed });

    // --- graph ---------------------------------------------------------------
    if (req.method === 'POST' && url.startsWith('/token')) {
      return send(200, { access_token: 'mock-graph-token', token_type: 'Bearer', expires_in: 3600 });
    }
    if (!/^Bearer mock-graph-token$/.test(String(req.headers.authorization || ''))) {
      return send(401, { error: { message: 'missing or bad bearer token' } });
    }

    const license = /^\/v1\.0\/users\/([^/]+)\/assignLicense$/.exec(url);
    if (req.method === 'POST' && license) {
      if (failMode) return send(500, { error: { message: 'mock: license service unavailable' } });
      licensed.push(decodeURIComponent(license[1]));
      return send(200, {});
    }
    const one = /^\/v1\.0\/users\/([^/]+)$/.exec(url);
    if (req.method === 'GET' && one) {
      const upn = decodeURIComponent(one[1]);
      const id = directory.get(upn);
      return id ? send(200, { id, userPrincipalName: upn }) : send(404, { error: { message: 'not found' } });
    }
    if (req.method === 'POST' && url === '/v1.0/users') {
      if (failMode) return send(500, { error: { message: 'mock: graph unavailable' } });
      const b = body();
      const id = `mock-aad-${++seq}`;
      directory.set(String(b.userPrincipalName), id);
      created.push(String(b.userPrincipalName));
      return send(201, { id });
    }
    return send(404, { error: { message: `mock: no route for ${req.method} ${url}` } });
  });
});

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`mock Microsoft Graph listening on http://localhost:${PORT}`);
});
