// Device simulations, run on demand (not part of `node --test`): the player's main flows at iPad, iPhone and Mac sizes,
// with touch, screen size and pixel density emulated in Chromium. This is not Safari: it checks layout and flow, not
// WebKit's own behaviour (playback rules, safe areas around the notch and the Home bar).
// For each device: the start screen; choosing the player role; Remote setup with a Firebase database; the QR code read
// from a screenshot and opened on a phone; the phone's test answered; a folder chosen; a video playing with its
// controls; the subtitles panel; the remote's pause, which must show nothing; Up next; the resume card; Settings;
// an MKV opening.
// It saves a screenshot of each step, and a contact sheet per device, and fails on script errors, a QR code that does
// not read, and controls that are cut off, covered, overlapping or smaller than 44 px, or text under 11 px.
// Run:  npm i --prefix <folder> jsqr pngjs
//       NODE_PATH=$(npm root -g):<folder>/node_modules node tests/devices.sim.js [screenshot folder] [device name part]
//       SCHEME=dark ... runs it with the devices set to dark (light by default)
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const { devices } = require('playwright');
const jsQR = require('jsqr'), { PNG } = require('pngjs');
const { openPage, FB_HOST } = require('./harness');
const { audit } = require('./audit');

const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'study-player-sim'));
const ONLY = (process.argv[3] || '').toLowerCase();
const SCHEME = process.env.SCHEME === 'dark' ? 'dark' : 'light';
const CLIP = path.join(__dirname, 'clip.webm'); // 30 s
const MKV = path.join(__dirname, 'Some.Show.S01E02.1080p.WEB-DL.x264.mkv');
const dev = n => { const { defaultBrowserType, ...d } = devices[n]; return d };
const PHONES = { 'iPhone 15': dev('iPhone 15'), 'iPhone SE': dev('iPhone 8') }; // today's SE is 375 × 667, like the iPhone 8
const DEVICES = [
  { name: 'iPad Pro 11 landscape', ctx: dev('iPad Pro 11 landscape'), phone: 'iPhone 15' },
  { name: 'iPad portrait', ctx: dev('iPad (gen 7)'), phone: 'iPhone SE' },
  { name: 'iPad mini', ctx: dev('iPad Mini'), phone: 'iPhone 15' },
  { name: 'iPhone 15', ctx: PHONES['iPhone 15'], phone: 'iPhone SE' },
  { name: 'iPhone SE', ctx: PHONES['iPhone SE'], phone: 'iPhone 15' },
  { name: 'Mac window', ctx: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, userAgent: devices['Desktop Safari'].userAgent }, phone: 'iPhone 15' },
].filter(d => d.name.toLowerCase().includes(ONLY));
const VIDS = [['Week 1', '01 Introduction and course overview'], ['Week 1', '02 The first law of thermodynamics, with worked examples'], ['Week 2', '03 Entropy']];

function course() { // Thermodynamics/Week 1/…, Thermodynamics/Week 2/… (copies of the 30 s clip)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-course-'));
  for (const [w, n] of VIDS) { fs.mkdirSync(path.join(dir, 'Thermodynamics', w), { recursive: true }); fs.copyFileSync(CLIP, path.join(dir, 'Thermodynamics', w, n + '.webm')) }
  return { root: path.join(dir, 'Thermodynamics'), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

async function readQR(page) { // a camera's view: the code and a little of the screen around it
  const b = await page.locator('#qr').boundingBox(), m = 21, vp = page.viewportSize();
  const x = Math.max(0, b.x - m), y = Math.max(0, b.y - m);
  const png = PNG.sync.read(await page.screenshot({ clip: { x, y, width: Math.min(vp.width - x, b.width + 2 * m), height: Math.min(vp.height - y, b.height + 2 * m) } }));
  const code = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  return code ? code.data : '';
}

async function runDevice(d) {
  const dir = path.join(OUT, d.name.replace(/\W+/g, '-').toLowerCase());
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const steps = [], problems = [], phoneErrors = []; let n = 0;
  const c = course(), t = await openPage({ role: '', code: '', context: { ...d.ctx, colorScheme: SCHEME } });
  const page = t.page, touch = !!d.ctx.hasTouch;
  const tap = (p, sel) => p !== page || touch ? p.tap(sel) : p.click(sel); // the phones are touch screens
  const until = (p, fn, arg, timeout = 15000) => p.waitForFunction(fn, arg, { timeout });
  const shot = async (p, step, who = d.name, settle = 450) => {
    await p.waitForTimeout(settle); // let a panel finish moving in
    const file = path.join(dir, String(++n).padStart(2, '0') + ' ' + (p === page ? '' : who + ' - ') + step.replace(/[\/:]/g, ' ') + '.png');
    await p.screenshot({ path: file });
    const found = await audit(p); steps.push({ step: (p === page ? '' : who + ': ') + step, found });
  };
  const uiOff = () => until(page, () => document.getElementById('app').classList.contains('off'), null, 10000);
  const showControls = async () => { if (await page.evaluate(() => document.getElementById('app').classList.contains('off'))) { await tap(page, '#touch'); await page.waitForTimeout(400) } };
  let phoneCtx, phone;
  const shortcut = async word => { // the Shortcut's POST, with the URL and value the controller panel shows
    const [u, val] = await phone.evaluate(() => [document.getElementById('url').value, document.getElementById('fbVal').value]);
    const st = await phone.evaluate(([u, c]) => fetch(u, { method: 'POST', body: JSON.stringify({ c }) }).then(r => r.status), [u, val.replace(/^toggle\./, word + '.')]);
    if (st !== 200) throw new Error('the Shortcut got ' + st);
  };
  try {
    await shot(page, 'start screen');
    // the first visit: Settings → This device is → Player
    await tap(page, '#libBtn2'); await shot(page, 'sidebar, nothing chosen yet');
    await tap(page, '#setBtn'); await page.selectOption('#roleSel', 'player'); await shot(page, 'settings, player chosen');
    await tap(page, '#setDone'); await page.waitForTimeout(300);
    if (await page.evaluate(() => document.getElementById('lib').classList.contains('on'))) await tap(page, '#libBtn2');
    // Remote: the Firebase database, then the QR code
    await tap(page, '#gear2'); await shot(page, 'remote, before Firebase');
    await page.fill('#fbUrl', 'https://' + FB_HOST + '/'); await tap(page, '#fbUse'); await t.advance(2000);
    await until(page, () => document.querySelector('#qr svg') && /firebasedatabase/.test(document.getElementById('qr').dataset.url || ''));
    await shot(page, 'remote with the QR code');
    const url = await readQR(page);
    if (!/\/setup\.html#studyplay-[a-z0-9]+\.[a-z0-9]+@/.test(url)) throw new Error('the QR code did not read: ' + JSON.stringify(url));
    // the phone: the Camera opens the setup page, then the controller panel, then the test
    phoneCtx = await page.context().browser().newContext({ ...PHONES[d.phone], colorScheme: SCHEME, ignoreHTTPSErrors: true });
    phone = await phoneCtx.newPage(); phone.on('pageerror', e => phoneErrors.push(e.message));
    await phone.goto(url); await shot(phone, 'setup page from the QR code', d.phone);
    await phone.tap('#open'); await phone.waitForURL(/as=controller/);
    await until(phone, () => document.getElementById('sheet').classList.contains('on')); await shot(phone, 'controller panel', d.phone);
    await phone.tap('#test');
    await until(phone, () => document.getElementById('flash').textContent === 'The player answered' && document.getElementById('flash').classList.contains('on'));
    await shot(phone, 'the player answered', d.phone);
    await until(page, () => /Test from the controller/.test(document.getElementById('flash').textContent));
    await shot(page, 'test received from the phone');
    await tap(page, '#close');
    // a course folder; the second video was watched partway three days ago
    await page.evaluate(k => { localStorage.setItem('pos:' + k, '20'); localStorage.setItem('dur:' + k, '30.008'); localStorage.setItem('seen:' + k, String(Date.now() - 3 * 86400e3)) }, 'Thermodynamics/Week 1/' + VIDS[1][1] + '.webm');
    await page.setInputFiles('#dir', c.root);
    await until(page, () => document.querySelector('#flist .it.fold')); await shot(page, 'library, folders');
    await tap(page, '#flist .it.fold[data-f="Week 1"]'); await until(page, () => document.querySelector('#vlist .it.vid')); await shot(page, 'library, Week 1');
    await tap(page, '#vlist .it.vid >> nth=0');
    await until(page, () => !document.getElementById('v').paused && document.getElementById('v').currentTime > 0.3);
    await showControls(); await shot(page, 'playing, controls shown');
    await tap(page, '#subBtn'); await shot(page, 'subtitles panel'); await tap(page, '#subDone');
    // the remote pauses and plays: nothing may appear over the video
    await uiOff();
    await shortcut('pause'); await until(page, () => document.getElementById('v').paused);
    await page.waitForTimeout(300);
    const quiet = await page.evaluate(() => ({ off: document.getElementById('app').classList.contains('off'), flash: document.getElementById('flash').classList.contains('on') }));
    if (!quiet.off || quiet.flash) problems.push('the remote’s pause showed something on the player: ' + JSON.stringify(quiet));
    await shot(page, 'paused from the remote, nothing shown');
    await shortcut('play'); await until(page, () => !document.getElementById('v').paused);
    // the end of the first video: Up next offers the second
    await page.evaluate(() => { const v = document.getElementById('v'); v.currentTime = v.duration - 0.6 });
    await until(page, () => !document.getElementById('upnext').hidden); await shot(page, 'Up next');
    await tap(page, '#unGo');
    await until(page, () => !document.getElementById('resume').hidden); await shot(page, 'resume card');
    await tap(page, '#rsGo'); await until(page, () => !document.getElementById('v').paused);
    // Settings, at the new choices
    await showControls(); await tap(page, '#libBtn');
    if (await page.evaluate(() => innerWidth <= 760 && document.getElementById('lib').classList.contains('two'))) await tap(page, '#pvBack'); // a phone: back to the folders
    await tap(page, '#setBtn');
    await page.locator('#s_atEnd').scrollIntoViewIfNeeded(); await shot(page, 'settings, resume and Up next');
    await tap(page, '#setDone');
    // opening an MKV: the frame that says what is being prepared, while the video is read
    await page.setInputFiles('#file', MKV);
    await until(page, () => !document.getElementById('opening').hidden); await shot(page, 'opening an MKV', d.name, 0);
    await until(page, () => document.getElementById('v').classList.contains('ready')); await shot(page, 'the MKV playing');
  } catch (e) {
    problems.push('the flow stopped: ' + e.message.split('\n')[0]);
    try { await page.screenshot({ path: path.join(dir, 'zz where it stopped.png') }) } catch (e2) {}
  } finally {
    if (phoneCtx) await phoneCtx.close().catch(() => {});
    try { await t.close() } catch (e) { problems.push(e.message.split('\n').slice(0, 3).join(' ')) }
    c.done();
  }
  for (const e of phoneErrors) problems.push('script error on the phone: ' + e);
  const shots = fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort().map(f => path.join(dir, f));
  try { execFileSync('montage', ['-label', '%t', '-pointsize', '15', '-geometry', '560x560>+10+10', '-tile', '4x', '-background', '#2a2a2a', '-fill', '#ffffff', ...shots, path.join(OUT, d.name.replace(/\W+/g, '-').toLowerCase() + '.png')]) } catch (e) {}
  return { device: d.name, steps, problems };
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  let bad = 0;
  for (const d of DEVICES) {
    const r = await runDevice(d);
    console.log('\n## ' + r.device);
    for (const s of r.steps) { console.log((s.found.length ? '✗ ' : '✓ ') + s.step); for (const f of s.found) console.log('    ' + f); bad += s.found.length }
    for (const p of r.problems) console.log('✗ ' + p);
    bad += r.problems.length;
  }
  console.log('\nScreenshots and contact sheets: ' + OUT);
  console.log(bad ? bad + ' problem(s) found' : 'No problems found');
  process.exit(bad ? 1 : 0);
})();
