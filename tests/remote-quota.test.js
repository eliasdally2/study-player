// Regression tests for the ntfy remote. ntfy.sh allows 250 published messages a day per IP address,
// so the player must not publish messages by itself while it sits idle.
// Run from the repository folder: node --test   (needs Node 22 and Playwright with Chromium)
//
// The page talks to a local fake ntfy over real HTTPS: Chromium's only proxy tunnels ntfy.sh to the
// fake and refuses every other host, so nothing reaches the real ntfy.sh. The fake copies
// the real server: Server-Sent Events carry "open" and "keepalive" events (every 45 s), while the
// WebSocket endpoint keeps the link alive with WebSocket ping frames, which page JavaScript never sees.
const { test } = require('node:test');
const assert = require('node:assert');
const { chromium } = require('playwright');
const http = require('http'), https = require('https'), net = require('net'), fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TOPIC = 'studyplay-testchannel01', KEY = 'abcdefghijkmnpqrstuvw';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };

function tlsCert() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-ntfy-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=ntfy.sh',
    '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem')], { stdio: 'ignore' });
  return { key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) };
}

function staticServer() {
  return http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p === '/') p = '/index.html';
    const f = path.join(ROOT, p);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end() }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
}

class FakeNtfy {
  constructor() { this.published = []; this.connections = 0; this.sse = new Set(); this.ws = new Set(); this.silent = false; this.quotaUsedUp = false; this.id = 0; this.now = () => Date.now() }
  async event(obj) { return { id: 'm' + (++this.id), time: Math.floor((await this.now()) / 1000), topic: TOPIC, ...obj } }
  async deliver(message) {
    const m = await this.event({ event: 'message', message });
    for (const res of this.sse) res.write('data: ' + JSON.stringify(m) + '\n\n');
    for (const ws of this.ws) ws.send(JSON.stringify(m));
  }
  async keepalive() { // the WebSocket endpoint sends a ping frame instead, invisible to the page
    if (this.silent) return;
    const m = await this.event({ event: 'keepalive' });
    for (const res of this.sse) res.write('event: keepalive\ndata: ' + JSON.stringify(m) + '\n\n');
  }
  async handle(req, res) {
    const cors = { 'access-control-allow-origin': '*' };
    const url = new URL(req.url, 'https://ntfy.sh');
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...cors, 'access-control-allow-methods': '*', 'access-control-allow-headers': '*' }); return res.end() }
    if (url.pathname === '/v1/account') {
      const resetAt = Math.floor((await this.now()) / 1000) + 3 * 3600;
      res.writeHead(200, { ...cors, 'content-type': 'application/json' });
      return res.end(JSON.stringify({ role: 'anonymous', limits: { basis: 'ip', messages: 250 }, stats: { messages: this.quotaUsedUp ? 250 : this.published.length, messages_remaining: this.quotaUsedUp ? 0 : 250 - this.published.length, reset_at: resetAt } }));
    }
    if (/\/sse$/.test(url.pathname)) {
      this.connections++;
      res.writeHead(200, { ...cors, 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write('event: open\ndata: ' + JSON.stringify(await this.event({ event: 'open' })) + '\n\n');
      this.sse.add(res); req.on('close', () => this.sse.delete(res));
      return;
    }
    if (req.method === 'POST') {
      let body = ''; for await (const c of req) body += c;
      if (this.quotaUsedUp) { // the exact reply ntfy.sh gives (code 42908)
        res.writeHead(429, { ...cors, 'content-type': 'application/json' });
        return res.end(JSON.stringify({ code: 42908, http: 429, error: 'limit reached: daily message quota reached; increase your limits with a paid plan, see https://ntfy.sh', link: 'https://ntfy.sh/docs/publish/#limitations' }) + '\n');
      }
      this.published.push(body.replace(/\.[a-z0-9]{16,}$/, ''));
      res.writeHead(200, { ...cors, 'content-type': 'application/json' }); res.end('{}');
      return this.deliver(body);
    }
    res.writeHead(404, cors); res.end();
  }
}

async function openPage({ role = 'player', query = '' } = {}) {
  const fake = new FakeNtfy();
  const ntfy = https.createServer(tlsCert(), (q, r) => fake.handle(q, r).catch(e => { console.error(e); r.destroy() }));
  const site = staticServer();
  const proxy = http.createServer((q, r) => { r.writeHead(403); r.end() });
  proxy.on('connect', (req, sock, head) => {
    if (req.url !== 'ntfy.sh:443') { sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return }
    const up = net.connect(ntfy.address().port, '127.0.0.1', () => { sock.write('HTTP/1.1 200 Connection Established\r\n\r\n'); up.write(head); up.pipe(sock); sock.pipe(up) });
    up.on('error', () => sock.destroy()); sock.on('error', () => up.destroy());
  });
  await Promise.all([ntfy, site, proxy].map(s => new Promise(r => s.listen(0, '127.0.0.1', r))));
  const browser = await chromium.launch({ proxy: { server: 'http://127.0.0.1:' + proxy.address().port, bypass: '127.0.0.1' }, args: ['--ignore-certificate-errors'] });
  const errors = [];
  const newPage = async () => { const p = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage(); p.on('pageerror', e => errors.push(e.message)); return p };
  const page = await newPage();
  fake.now = () => page.evaluate(() => Date.now());
  await page.clock.install();
  await page.routeWebSocket(/ntfy\.sh/, async ws => {
    fake.connections++; fake.ws.add(ws); ws.onClose(() => fake.ws.delete(ws));
    ws.send(JSON.stringify(await fake.event({ event: 'open' })));
  });
  await page.addInitScript(r => {
    localStorage.setItem('role', r);
    window.__visible = true; // lets a test send the page to the background and back
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.__visible ? 'visible' : 'hidden' });
  }, role);
  await page.goto(`http://127.0.0.1:${site.address().port}/index.html${query}#${TOPIC}.${KEY}`);
  const t = { page, fake, sim: 0, lastKeepalive: 0 };
  t.advance = async ms => { // move the page's clock forward; ntfy sends a keepalive every 45 s
    for (let i = 0; i < ms; i += 1000) {
      await page.clock.runFor(1000); t.sim += 1000;
      if (t.sim - t.lastKeepalive >= 45000) { t.lastKeepalive = t.sim; await fake.keepalive() }
      await page.waitForTimeout(i % 5000 === 0 ? 15 : 0);
    }
  };
  t.claims = () => fake.published.filter(b => b.startsWith('claim-')).length;
  t.openController = async () => { // a second device on the same channel, on the real clock
    const c = await newPage();
    await c.addInitScript(() => localStorage.setItem('role', 'controller'));
    await c.goto(`http://127.0.0.1:${site.address().port}/index.html?as=controller#${TOPIC}.${KEY}`);
    return c;
  };
  t.close = async () => {
    await browser.close(); for (const s of [ntfy, site, proxy]) { s.closeAllConnections(); s.close() }
    assert.deepStrictEqual(errors, [], 'script errors on the page');
  };
  await t.advance(2000);
  return t;
}

test('an idle player on screen publishes nothing after its first claim, for an hour', async () => {
  const t = await openPage();
  try {
    await t.advance(60 * 60 * 1000);
    assert.deepStrictEqual(t.fake.published.length, 1, 'messages published in one idle hour: ' + JSON.stringify(t.fake.published.slice(0, 5)));
    assert.strictEqual(t.fake.connections, 1, 'the link was reopened although ntfy kept it alive');
  } finally { await t.close() }
});

test('a Shortcut command still reaches the player after an idle hour', async () => {
  const t = await openPage();
  try {
    await t.advance(60 * 60 * 1000);
    await t.fake.deliver('toggle.' + KEY); // what the Shortcut's publish URL does
    await t.advance(1000);
    assert.strictEqual(await t.page.textContent('#flash'), 'Remote: toggle');
  } finally { await t.close() }
});

test('a link that goes silent is reopened within about a minute, without publishing', async () => {
  const t = await openPage();
  try {
    t.fake.silent = true; // network dropped without the socket noticing: no more keepalives
    await t.advance(3 * 60 * 1000);
    assert.ok(t.fake.connections >= 3, 'the player did not notice the silent link; connections: ' + t.fake.connections);
    assert.strictEqual(t.fake.published.length, 1, 'reconnecting published messages: ' + JSON.stringify(t.fake.published));
  } finally { await t.close() }
});

test('coming back to the player claims the remote once', async () => {
  const t = await openPage();
  try {
    await t.page.evaluate(() => { window.__visible = false; document.dispatchEvent(new Event('visibilitychange')) });
    await t.advance(10000);
    await t.page.evaluate(() => { window.__visible = true; document.dispatchEvent(new Event('visibilitychange')) });
    await t.advance(10000);
    assert.strictEqual(t.claims(), 2, 'claims: ' + JSON.stringify(t.fake.published));
  } finally { await t.close() }
});

test("the controller's test gets the player's answer", async () => {
  const t = await openPage();
  try {
    const c = await t.openController();
    await c.waitForFunction(() => document.getElementById('sheet').classList.contains('on'));
    await c.waitForTimeout(500); // let the controller's link open
    await c.click('#test');
    await c.waitForFunction(() => document.getElementById('cdot').className === 'sdot ok', null, { timeout: 5000 });
    assert.deepStrictEqual(t.fake.published.map(b => b.replace(/-.*/, '')), ['claim', 'ping', 'pong']);
  } finally { await t.close() }
});

test("the controller's test says when ntfy's daily limit is used up", async () => {
  const t = await openPage({ role: 'controller', query: '?as=controller' });
  try {
    t.fake.quotaUsedUp = true;
    await t.page.click('#test');
    await t.advance(10000); // longer than the 8 s wait for the player's answer
    const msg = await t.page.textContent('#cstt');
    console.log('controller shows:', msg);
    assert.match(msg, /daily limit/i);
    assert.match(msg, /resets/i);
  } finally { await t.close() }
});
