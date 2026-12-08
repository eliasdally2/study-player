// Test harness: the real page in Chromium against a local fake ntfy over real HTTPS.
// Chromium's only proxy tunnels ntfy.sh to the fake and refuses every other host, so nothing reaches
// the real ntfy.sh. The fake copies the real server: Server-Sent Events carry "open" and "keepalive"
// events (every 45 s), the WebSocket endpoint keeps the link alive with ping frames that page
// JavaScript never sees, and published messages count against a daily counter per network address
// (250 a day; each address's day ends at its own fixed time; HTTP 429 code 42908 once used up).
// Any Firebase Realtime Database address is tunneled to a fake Firebase that copies the real REST API (checked
// against live databases): Server-Sent Events with "put" events and a "keep-alive" event after 30 s of quiet,
// POST adds a child with a time-ordered push ID, 401 "Permission denied" when the rules refuse, and 404 for an
// address with no database. Only FB_HOST has a database; its rules are the ones the setup steps give.
const assert = require('node:assert');
const { chromium } = require('playwright');
const http = require('http'), https = require('https'), net = require('net'), fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TOPIC = 'studyplay-testchannel01', KEY = 'abcdefghijkmnpqrstuvw';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const LIMIT = 250, DAY = 86400;
const FB_HOST = 'studyplay-test-default-rtdb.europe-west1.firebasedatabase.app';
const PUSH = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz'; // Firebase push IDs: time, then a counter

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
  constructor() {
    this.published = []; this.connections = 0; this.accountReads = 0; this.sse = new Set(); this.ws = new Set();
    this.silent = false; this.id = 0; this.now = async () => Date.now();
    this.address = 'home'; // the network address the page's requests come from
    this.counters = new Map(); this.nextOffset = 5; this.otherServers = [];
  }
  async counter(address = this.address) { // like ntfy: one counter per address, whose day ends at a fixed time
    const now = Math.floor((await this.now()) / 1000);
    let c = this.counters.get(address);
    if (!c) { c = { used: 0, reset: now + this.nextOffset * 3600 }; this.nextOffset += 4; this.counters.set(address, c) }
    while (now >= c.reset) { c.used = 0; c.reset += DAY }
    return c;
  }
  async event(obj) { return { id: 'm' + (++this.id), time: Math.floor((await this.now()) / 1000), topic: TOPIC, ...obj } }
  async deliver(message) {
    const m = await this.event({ event: 'message', message });
    for (const res of this.sse) res.write('data: ' + JSON.stringify(m) + '\n\n');
    for (const ws of this.ws) ws.send(JSON.stringify(m));
  }
  async shortcut(command, address = this.address) { // the Shortcut's publish URL, from the iPhone's address
    const c = await this.counter(address);
    if (c.used >= LIMIT) return 429;
    c.used++; await this.deliver(command + '.' + KEY); return 200;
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
      this.accountReads++;
      const c = await this.counter();
      // ntfy.sh runs on several servers, which keep separate counts below 25: a test can make the next
      // reads come from servers that have counted other numbers for the same address
      const used = this.otherServers.length ? this.otherServers.shift() : c.used;
      res.writeHead(200, { ...cors, 'content-type': 'application/json' });
      return res.end(JSON.stringify({ username: '*', role: 'anonymous', limits: { basis: 'ip', messages: LIMIT }, stats: { messages: used, messages_remaining: LIMIT - used, reset_at: c.reset } }));
    }
    if (/\/sse$/.test(url.pathname)) {
      this.connections++;
      res.writeHead(200, { ...cors, 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write('event: open\ndata: ' + JSON.stringify(await this.event({ event: 'open' })) + '\n\n');
      this.sse.add(res); req.on('close', () => this.sse.delete(res));
      return;
    }
    if (req.method === 'POST') {
      let body = ''; for await (const ch of req) body += ch;
      const c = await this.counter();
      if (c.used >= LIMIT) { // the exact reply ntfy.sh gives
        res.writeHead(429, { ...cors, 'content-type': 'application/json' });
        return res.end(JSON.stringify({ code: 42908, http: 429, error: 'limit reached: daily message quota reached; increase your limits with a paid plan, see https://ntfy.sh', link: 'https://ntfy.sh/docs/publish/#limitations' }) + '\n');
      }
      c.used++;
      this.published.push(body.replace(/\.[a-z0-9]{16,}$/, ''));
      res.writeHead(200, { ...cors, 'content-type': 'application/json' }); res.end('{}');
      return this.deliver(body);
    }
    res.writeHead(404, cors); res.end();
  }
}

class FakeFirebase {
  constructor() {
    this.data = new Map(); this.listeners = new Set(); this.locked = false; this.silent = false;
    this.posts = []; this.streams = 0; this.n = 0; this.now = async () => Date.now();
  }
  channel(name = TOPIC) { if (!this.data.has(name)) this.data.set(name, new Map()); return this.data.get(name) }
  messages(name = TOPIC) { return [...this.channel(name).values()] }
  async pushId(ms) {
    if (ms === undefined) ms = await this.now();
    let t = '', s = '', n = ++this.n;
    for (let i = 0; i < 8; i++) { t = PUSH[ms % 64] + t; ms = Math.floor(ms / 64) }
    for (let i = 0; i < 12; i++) { s = PUSH[n % 64] + s; n = Math.floor(n / 64) }
    return t + s;
  }
  send(name, event, data) { for (const l of this.listeners) if (l.name === name) l.res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n') }
  async write(name, value, ms) { const id = await this.pushId(ms); this.channel(name).set(id, value); this.send(name, 'put', { path: '/' + id, data: value }); return id }
  shortcut(command) { this.posts.push(command); return this.write(TOPIC, { c: command + '.' + KEY }) } // the Shortcut's POST
  keepalive() { if (this.silent) return; for (const l of this.listeners) l.res.write('event: keep-alive\ndata: null\n\n') }
  async handle(req, res) {
    const cors = { 'access-control-allow-origin': req.headers.origin || '*' };
    const json = (code, body) => { res.writeHead(code, { ...cors, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' }); res.end(body) };
    if (req.headers.host.split(':')[0] !== FB_HOST) return json(404, '{\n  "error" : "404 Not Found"\n}\n');
    if (req.method === 'OPTIONS') { res.writeHead(200, { ...cors, 'access-control-allow-methods': 'OPTIONS,GET,POST,PUT,DELETE,PATCH' }); return res.end() }
    const m = /^\/([^/]+)(?:\/([^/]+))?\.json$/.exec(new URL(req.url, 'https://' + FB_HOST).pathname);
    const name = m ? decodeURIComponent(m[1]) : '', id = m && m[2] ? decodeURIComponent(m[2]) : '';
    const allowed = !this.locked && name.startsWith('studyplay-'); // the rules from the setup steps
    const deny = () => json(401, '{\n  "error" : "Permission denied"\n}\n');
    if (req.method === 'GET' && /text\/event-stream/.test(req.headers.accept || '')) {
      this.streams++;
      if (!allowed || id) { res.writeHead(401, { ...cors, 'content-type': 'text/plain' }); return res.end('Permission denied') }
      res.writeHead(200, { ...cors, 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' });
      const snap = Object.fromEntries(this.channel(name));
      res.write('event: put\ndata: ' + JSON.stringify({ path: '/', data: Object.keys(snap).length ? snap : null }) + '\n\n');
      const l = { name, res }; this.listeners.add(l); req.on('close', () => this.listeners.delete(l));
      return;
    }
    if (!allowed) return deny();
    if (req.method === 'GET') return json(200, JSON.stringify(Object.fromEntries(this.channel(name))) || 'null');
    if (req.method === 'POST' && !id) {
      let body = ''; for await (const ch of req) body += ch;
      let v; try { v = JSON.parse(body) } catch (e) { return json(400, '{\n  "error" : "Invalid data; couldn\'t parse JSON object, array, or value."\n}\n') }
      if (!v || typeof v.c !== 'string' || v.c.length >= 200 || Object.keys(v).some(k => k !== 'c')) return deny();
      this.posts.push(v.c.replace(/\.[a-z0-9]{16,}$/, ''));
      return json(200, JSON.stringify({ name: await this.write(name, v) }));
    }
    if (req.method === 'DELETE' && id) { if (this.channel(name).delete(id)) this.send(name, 'put', { path: '/' + id, data: null }); return json(200, 'null') }
    return deny(); // the rules allow no other writes, e.g. replacing the whole channel
  }
}

async function openPage({ role = 'player', query = '', context = {}, code = `${TOPIC}.${KEY}`, before } = {}) {
  const fake = new FakeNtfy(), fb = new FakeFirebase();
  const cert = tlsCert();
  const ntfy = https.createServer(cert, (q, r) => fake.handle(q, r).catch(e => { console.error(e); r.destroy() }));
  const fbServer = https.createServer(cert, (q, r) => fb.handle(q, r).catch(e => { console.error(e); r.destroy() }));
  const site = staticServer();
  const proxy = http.createServer((q, r) => { r.writeHead(403); r.end() });
  proxy.on('connect', (req, sock, head) => {
    const to = req.url === 'ntfy.sh:443' ? ntfy : /^[a-z0-9.-]+\.(firebaseio\.com|firebasedatabase\.app):443$/.test(req.url) ? fbServer : null;
    if (!to) { sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return }
    const up = net.connect(to.address().port, '127.0.0.1', () => { sock.write('HTTP/1.1 200 Connection Established\r\n\r\n'); up.write(head); up.pipe(sock); sock.pipe(up) });
    up.on('error', () => sock.destroy()); sock.on('error', () => up.destroy());
  });
  await Promise.all([ntfy, fbServer, site, proxy].map(s => new Promise(r => s.listen(0, '127.0.0.1', r))));
  const browser = await chromium.launch({ proxy: { server: 'http://127.0.0.1:' + proxy.address().port, bypass: '127.0.0.1' }, args: ['--ignore-certificate-errors'] });
  const errors = [];
  const newPage = async () => { const p = await (await browser.newContext({ ignoreHTTPSErrors: true, ...context })).newPage(); p.on('pageerror', e => errors.push(e.message)); return p };
  const page = await newPage();
  fake.now = fb.now = () => page.evaluate(() => Date.now());
  const pending = new Set(); // requests in flight; a never-ending event stream counts until its reply starts
  page.on('request', r => pending.add(r));
  page.on('response', r => { if (r.request().resourceType() === 'eventsource') pending.delete(r.request()) });
  page.on('requestfinished', r => pending.delete(r)); page.on('requestfailed', r => pending.delete(r));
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
  const url = p => `http://127.0.0.1:${site.address().port}/${p}`;
  if (before) await before({ fake, fb });
  await page.goto(url(`index.html${query}#${code}`));
  const t = { page, fake, fb, url, newPage, sim: 0, lastKeepalive: 0, lastFbKeepalive: 0 };
  t.advance = async ms => { // move the page's clock forward; ntfy sends a keepalive every 45 s, Firebase every 30 s
    for (let i = 0; i < ms; i += 1000) {
      await page.clock.runFor(1000); t.sim += 1000;
      if (t.sim - t.lastKeepalive >= 45000) { t.lastKeepalive = t.sim; await fake.keepalive() }
      if (t.sim - t.lastFbKeepalive >= 30000) { t.lastFbKeepalive = t.sim; fb.keepalive() }
      await page.waitForTimeout(i % 5000 === 0 ? 15 : 0);
      // the fake clock must not outrun the network: let requests in flight finish, as they would in real time
      if (pending.size) { for (let w = 0; pending.size && w < 200; w++) await page.waitForTimeout(10); await page.waitForTimeout(10) }
    }
  };
  t.claims = () => fake.published.filter(b => b.startsWith('claim-')).length;
  t.setOnePlayer = async on => { // Settings → Advanced → "One player at a time", as a person would
    await page.evaluate(() => { document.getElementById('setBtn').click(); document.getElementById('adv').open = true });
    await page.setChecked('#s_onePlayer', on);
    await page.evaluate(() => document.getElementById('setDone').click());
    await t.advance(1000);
  };
  t.setFirebase = async address => { // Remote → Firebase database address → Use, as a person would
    await page.evaluate(() => { if (!document.getElementById('sheet').classList.contains('on')) document.getElementById('remBtn').click() });
    await page.fill('#fbUrl', address);
    await page.click('#fbUse');
    await t.advance(2000);
  };
  t.background = () => page.evaluate(() => { window.__visible = false; document.dispatchEvent(new Event('visibilitychange')) });
  t.foreground = () => page.evaluate(() => { window.__visible = true; document.dispatchEvent(new Event('visibilitychange')) });
  t.openController = async (pairing = code) => { // a second device on the same channel, on the real clock
    const c = await newPage();
    await c.addInitScript(() => localStorage.setItem('role', 'controller'));
    await c.goto(url(`index.html?as=controller#${pairing}`));
    return c;
  };
  t.close = async () => {
    await browser.close(); for (const s of [ntfy, fbServer, site, proxy]) { s.closeAllConnections(); s.close() }
    assert.deepStrictEqual(errors, [], 'script errors on the page');
  };
  await t.advance(2000);
  return t;
}

module.exports = { openPage, TOPIC, KEY, LIMIT, FB_HOST };
