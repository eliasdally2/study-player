// Test harness: the real page in Chromium against a local fake Firebase Realtime Database and a fake OpenSubtitles,
// over real HTTPS. Chromium's only proxy tunnels Firebase database addresses (*.firebaseio.com, *.firebasedatabase.app)
// and OpenSubtitles' API and download hosts to the fakes, and refuses every other host; a test fails if a page tried to
// reach any other host. The fake copies the real REST API
// (checked against live databases and the Firebase database emulator): Server-Sent Events with "put" events and a
// "keep-alive" event after 30 s of quiet, POST adds a child with a time-ordered push ID, 401 "Permission denied" when
// the rules refuse, and 404 for an address with no database. Only FB_HOST has a database; its rules are the ones the
// setup guide gives.
const assert = require('node:assert');
const { chromium } = require('playwright');
const http = require('http'), https = require('https'), net = require('net'), fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TOPIC = 'studyplay-testchannel01', KEY = 'abcdefghijkmnpqrstuvw';
const FB_HOST = 'studyplay-test-default-rtdb.europe-west1.firebasedatabase.app';
const PAIRING = `${TOPIC}.${KEY}@${FB_HOST}`;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const PUSH = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz'; // Firebase push IDs: time, then a counter
const OS_KEY = 'TestOpenSubtitlesKey0123456789ab', OS_API = 'api.opensubtitles.com', OS_DL = 'www.opensubtitles.com';

function tlsCert() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-firebase-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=' + FB_HOST,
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
  shortcut(command) { return this.write(TOPIC, { c: command + '.' + KEY }) } // the Shortcut's POST, from the iPhone
  deliver(c) { return this.write(TOPIC, { c }) } // any other device's message on the channel
  keepalive() { if (this.silent) return; for (const l of this.listeners) l.res.write('event: keep-alive\ndata: null\n\n') }
  async handle(req, res) {
    const cors = { 'access-control-allow-origin': req.headers.origin || '*' };
    const json = (code, body) => { res.writeHead(code, { ...cors, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' }); res.end(body) };
    if (req.headers.host.split(':')[0] !== FB_HOST) return json(404, '{\n  "error" : "404 Not Found"\n}\n');
    if (req.method === 'OPTIONS') { res.writeHead(200, { ...cors, 'access-control-allow-methods': 'OPTIONS,GET,POST,PUT,DELETE,PATCH' }); return res.end() }
    const m = /^\/([^/]+)(?:\/([^/]+))?\.json$/.exec(new URL(req.url, 'https://' + FB_HOST).pathname);
    const name = m ? decodeURIComponent(m[1]) : '', id = m && m[2] ? decodeURIComponent(m[2]) : '';
    const allowed = !this.locked && name.startsWith('studyplay-'); // the rules from the setup guide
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
      this.posts.push(v.c.replace(/\.[a-z0-9]{16,}$/, '')); // what pages sent, without the password
      return json(200, JSON.stringify({ name: await this.write(name, v) }));
    }
    if (req.method === 'DELETE' && id) { if (this.channel(name).delete(id)) this.send(name, 'put', { path: '/' + id, data: null }); return json(200, 'null') }
    return deny(); // the rules allow no other writes, e.g. replacing the whole channel
  }
}

// OpenSubtitles' REST API as the player uses it: an Api-Key header on every call (403 "You cannot consume this service"
// without a valid one), wildcard CORS, GET /subtitles, POST /download returning a temporary link on www.opensubtitles.com
// and the downloads left, and 406 with OpenSubtitles' message once none are left.
class FakeOpenSubtitles {
  constructor() {
    this.searches = []; this.downloads = []; this.fetched = []; this.left = 5; this.linkCors = true; this.files = new Map(); this.n = 0;
    this.hash = ''; // the moviehash that the 'match' subtitle was made for
  }
  results(q) {
    const lang = q.languages || 'en', ep = { movie_name: 'Some Show - S01E02 - Pilot', title: 'Pilot', season_number: 1, episode_number: 2 };
    const sub = (id, release, downloads, extra = {}) => ({ id: String(id), type: 'subtitle', attributes: { subtitle_id: String(id), language: lang,
      download_count: downloads, hearing_impaired: false, machine_translated: false, ai_translated: false, release, moviehash_match: false,
      feature_details: ep, files: [{ file_id: id, cd_number: 1, file_name: release + '.srt' }], ...extra } });
    if (!/some show/.test(q.query || '')) return [];
    return [sub(102, 'Some.Show.S01E02.720p.HDTV.x264', 5400), sub(103, 'Some.Show.S01E02.SDH', 800, { hearing_impaired: true }),
      sub(101, 'Some.Show.S01E02.1080p.WEB-DL.x264', 1200, { moviehash_match: !!q.moviehash && q.moviehash === this.hash })];
  }
  srt(id) { return `1\r\n00:00:00,000 --> 00:00:20,000\r\nSubtitle ${id} <i>from</i> <font color="#ff0">OpenSubtitles</font>\r\n\r\n` }
  async handle(req, res) {
    const host = req.headers.host.split(':')[0], u = new URL(req.url, 'https://' + host), cors = { 'access-control-allow-origin': '*' };
    const json = (code, o) => { res.writeHead(code, { ...cors, 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)) };
    if (req.method === 'OPTIONS') { res.writeHead(200, { ...cors, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS', 'access-control-max-age': '3600' }); return res.end() }
    if (host === OS_DL) {
      this.fetched.push({ path: u.pathname, apiKey: req.headers['api-key'] || '' });
      const m = /^\/download\/([^/]+)\//.exec(u.pathname), body = m && this.files.get(m[1]);
      if (!body) { res.writeHead(410, { 'content-type': 'text/txt; charset=utf-8' }); return res.end('gone') }
      res.writeHead(200, { ...(this.linkCors ? cors : {}), 'content-type': 'application/x-subrip' }); return res.end(body);
    }
    if (req.headers['api-key'] !== OS_KEY) return json(403, { message: 'You cannot consume this service', request_id: 'x' });
    if (u.pathname === '/api/v1/infos/formats') return json(200, { data: { output_formats: ['ass', 'mpl', 'srt', 'sub', 'webvtt'] } });
    if (u.pathname === '/api/v1/subtitles' && req.method === 'GET') {
      const q = Object.fromEntries(u.searchParams); this.searches.push({ q, search: u.search });
      const data = this.results(q); return json(200, { total_pages: 1, total_count: data.length, per_page: 60, page: 1, data });
    }
    if (u.pathname === '/api/v1/download' && req.method === 'POST') {
      let body = ''; for await (const ch of req) body += ch; const b = JSON.parse(body || '{}'); this.downloads.push(b);
      const reset = new Date(Date.now() + 20 * 3600e3).toISOString();
      if (this.left <= 0) return json(406, { requests: this.downloads.length, remaining: 0, message: 'You have downloaded your allowed 5 subtitles for 24h.Your quota will be renewed in 20 hours and 0 minutes (' + reset.slice(0, 19).replace('T', ' ') + ' UTC) ts=1', reset_time: '20 hours and 0 minutes', reset_time_utc: reset });
      this.left--; const token = 'tok' + (++this.n); this.files.set(token, this.srt(b.file_id));
      return json(200, { link: `https://${OS_DL}/download/${token}/subfile/${b.file_id}.srt`, file_name: b.file_id + '.srt', requests: this.downloads.length, remaining: this.left, message: 'Your quota will be renewed in 20 hours and 0 minutes', reset_time: '20 hours and 0 minutes', reset_time_utc: reset });
    }
    return json(404, { message: 'not found' });
  }
}

async function openPage({ role = 'player', query = '', context = {}, code = PAIRING, before } = {}) {
  const fb = new FakeFirebase(), os = new FakeOpenSubtitles();
  const fbServer = https.createServer(tlsCert(), (q, r) => {
    const h = (q.headers.host || '').split(':')[0];
    ((h === OS_API || h === OS_DL) ? os : fb).handle(q, r).catch(e => { console.error(e); r.destroy() });
  });
  const site = staticServer();
  const outside = []; // hosts other than a Firebase database that a page tried to reach
  const proxy = http.createServer((q, r) => { outside.push(q.url); r.writeHead(403); r.end() });
  proxy.on('connect', (req, sock, head) => {
    if (!/^([a-z0-9.-]+\.(firebaseio\.com|firebasedatabase\.app)|api\.opensubtitles\.com|www\.opensubtitles\.com):443$/.test(req.url)) { outside.push(req.url); sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return }
    const up = net.connect(fbServer.address().port, '127.0.0.1', () => { sock.write('HTTP/1.1 200 Connection Established\r\n\r\n'); up.write(head); up.pipe(sock); sock.pipe(up) });
    up.on('error', () => sock.destroy()); sock.on('error', () => up.destroy());
  });
  await Promise.all([fbServer, site, proxy].map(s => new Promise(r => s.listen(0, '127.0.0.1', r))));
  const browser = await chromium.launch({ proxy: { server: 'http://127.0.0.1:' + proxy.address().port, bypass: '127.0.0.1' }, args: ['--ignore-certificate-errors'] });
  const errors = [];
  const newPage = async () => { const p = await (await browser.newContext({ ignoreHTTPSErrors: true, ...context })).newPage(); p.on('pageerror', e => errors.push(e.message)); return p };
  const page = await newPage();
  fb.now = () => page.evaluate(() => Date.now());
  const pending = new Set(); // requests in flight; a never-ending event stream counts until its reply starts
  page.on('request', r => pending.add(r));
  page.on('response', r => { if (r.request().resourceType() === 'eventsource') pending.delete(r.request()) });
  page.on('requestfinished', r => pending.delete(r)); page.on('requestfailed', r => pending.delete(r));
  await page.clock.install();
  await page.addInitScript(r => {
    localStorage.setItem('role', r);
    window.__visible = true; // lets a test send the page to the background and back
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.__visible ? 'visible' : 'hidden' });
  }, role);
  const url = p => `http://127.0.0.1:${site.address().port}/${p}`;
  if (before) await before({ fb, os });
  await page.goto(url(`index.html${query}#${code}`));
  const t = { page, fb, os, url, newPage, sim: 0, lastKeepalive: 0 };
  t.advance = async ms => { // move the page's clock forward; Firebase sends a keep-alive after 30 s of quiet
    for (let i = 0; i < ms; i += 1000) {
      await page.clock.runFor(1000); t.sim += 1000;
      if (t.sim - t.lastKeepalive >= 30000) { t.lastKeepalive = t.sim; fb.keepalive() }
      await page.waitForTimeout(i % 5000 === 0 ? 15 : 0);
      // the fake clock must not outrun the network: let requests in flight finish, as they would in real time
      if (pending.size) { for (let w = 0; pending.size && w < 200; w++) await page.waitForTimeout(10); await page.waitForTimeout(10) }
    }
  };
  t.claims = () => fb.posts.filter(b => b.startsWith('claim-')).length;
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
    await browser.close(); for (const s of [fbServer, site, proxy]) { s.closeAllConnections(); s.close() }
    assert.deepStrictEqual(errors, [], 'script errors on the page');
    assert.deepStrictEqual(outside, [], 'a page tried to reach a host other than a Firebase database or OpenSubtitles');
  };
  await t.advance(2000);
  return t;
}

module.exports = { openPage, TOPIC, KEY, FB_HOST, PAIRING, OS_KEY };
