// Layout at phone, iPad and Mac sizes (emulated in Chromium): nothing cut off, covered or too small on the screens
// used most. The checks are tests/audit.js, the same ones the device simulation (tests/devices.sim.js) runs.
// Run from the repository folder: node --test   (needs Node 22 and Playwright with Chromium)
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { devices } = require('playwright');
const { openPage, PAIRING } = require('./harness');
const { audit } = require('./audit');

const CLIP = path.join(__dirname, 'clip.webm'); // 30 s
const until = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 15000 });
const dev = n => { const { defaultBrowserType, ...d } = devices[n]; return d };
const SIZES = [['iPhone SE', dev('iPhone 8')], ['iPhone 15', dev('iPhone 15')], ['iPad Pro 11 landscape', dev('iPad Pro 11 landscape')],
  ['iPad mini', dev('iPad Mini')], ['Mac window', { viewport: { width: 1440, height: 900 } }]];

function course() { // Course/Week 1/a.webm, b.webm
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'layout-'));
  fs.mkdirSync(path.join(dir, 'Course', 'Week 1'), { recursive: true });
  for (const n of ['a', 'b']) fs.copyFileSync(CLIP, path.join(dir, 'Course', 'Week 1', n + '.webm'));
  return { root: path.join(dir, 'Course'), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('on a phone, the sidebar closed after opening a folder leaves nothing on screen', async () => {
  const c = course(), t = await openPage({ context: dev('iPhone 15') });
  try {
    await t.page.setInputFiles('#dir', c.root);
    await until(t, () => document.querySelector('#flist .it.fold'));
    await t.page.tap('#flist .it.fold[data-f="Week 1"]');
    await until(t, () => document.querySelector('#vlist .it.vid'));
    await t.page.tap('#vlist .it.vid >> nth=0');
    await until(t, () => !document.getElementById('v').paused);
    await t.page.waitForTimeout(600); // the sidebar slides away
    const lib = await t.page.evaluate(() => ({
      right: Math.round(Math.max(...[...document.querySelectorAll('#lib, #lib *')].map(e => e.getBoundingClientRect().right))),
      drawn: document.getElementById('lib').checkVisibility({ visibilityProperty: true }) }));
    assert.deepStrictEqual(lib, { right: lib.right, drawn: false }, 'the closed sidebar is still drawn (its shadow, and its buttons for VoiceOver)');
    assert.ok(lib.right <= 0, `the closed sidebar still shows ${lib.right} px at the left edge`);
  } finally { await t.close(); c.done() }
});

for (const [name, ctx] of SIZES) test(`the player's controls pass the layout checks on ${name}`, async () => {
  const t = await openPage({ context: ctx });
  try {
    await t.page.setInputFiles('#file', CLIP);
    await until(t, () => !document.getElementById('v').paused && document.getElementById('v').currentTime > 0.2);
    if (await t.page.evaluate(() => document.getElementById('app').classList.contains('off'))) {
      await (ctx.hasTouch ? t.page.tap('#touch') : t.page.click('#touch')); await t.page.waitForTimeout(400);
    }
    assert.strictEqual(await t.page.evaluate(() => document.getElementById('app').classList.contains('off')), false, 'controls not shown');
    assert.deepStrictEqual(await audit(t.page), []);
  } finally { await t.close() }
});

test('the setup page the QR code opens shows the whole Shortcut URL, value and code on an iPhone', async () => {
  const t = await openPage({ context: dev('iPhone 8') });
  try {
    await t.page.goto(t.url('setup.html#' + PAIRING));
    const cut = await t.page.evaluate(() => ['url', 'val', 'code'].filter(id => { const e = document.getElementById(id); return e.scrollHeight > e.clientHeight + 1 }));
    assert.deepStrictEqual(cut, [], 'fields that hide part of their text');
    assert.deepStrictEqual(await audit(t.page), []);
  } finally { await t.close() }
});
