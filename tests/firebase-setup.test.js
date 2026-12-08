// Setting up the Firebase database: the Remote panel, the pairing (code, QR code and page address), the setup page the
// QR code opens on the controller device, the guide, and the problems a person can run into on the way.
// Run from the repository folder: node --test   (needs Node 22 and Playwright with Chromium)
const { test } = require('node:test');
const assert = require('node:assert');
const { openPage, TOPIC, KEY, FB_HOST, PAIRING } = require('./harness');

const NO_FB = `${TOPIC}.${KEY}`;
const fbText = p => p.textContent('#fbTxt');

test('without a database the Remote panel asks for one; once set up it connects and the pairing carries it', async () => {
  const t = await openPage({ code: NO_FB });
  try {
    assert.match(await fbText(t.page), /^Not set up yet/);
    assert.strictEqual(await t.page.textContent('#stt'), 'Set up Firebase above to use the remote.');
    assert.strictEqual(await t.page.evaluate(() => document.getElementById('pairBox').hidden), true, 'a QR code is offered with no database');
    assert.strictEqual(t.fb.streams, 0);
    await t.setFirebase('https://' + FB_HOST + '/');
    assert.match(await fbText(t.page), /^Connected/);
    assert.strictEqual(await t.page.evaluate(() => document.getElementById('pairBox').hidden), false);
    assert.strictEqual(await t.page.inputValue('#code'), PAIRING, 'the pairing code has no database');
    assert.strictEqual(await t.page.getAttribute('#qr', 'data-url'), t.url('setup.html#' + PAIRING), 'the QR code has no database');
    assert.ok((await t.page.evaluate(() => location.hash)).endsWith('@' + FB_HOST), 'the page address has no database');
    await t.setFirebase(''); // an empty address stops using the database
    assert.match(await fbText(t.page), /^Not set up yet/);
    assert.strictEqual(await t.page.inputValue('#code'), NO_FB);
  } finally { await t.close() }
});

test('a wrong address, a missing database or missing rules are explained, and fixing the rules is noticed', async () => {
  const t = await openPage({ code: NO_FB });
  try {
    await t.setFirebase('https://example.com/abc');
    assert.match(await fbText(t.page), /not a Firebase database address/i);
    assert.strictEqual(await t.page.inputValue('#code'), NO_FB, 'a wrong address was saved');
    await t.setFirebase('https://studyplay-missing-default-rtdb.firebaseio.com');
    assert.match(await fbText(t.page), /No Firebase database at this address/);
    t.fb.locked = true; // the database is still in locked mode
    await t.setFirebase(FB_HOST);
    assert.match(await fbText(t.page), /rules/);
    assert.strictEqual(await t.page.textContent('#stt'), 'Firebase is not working. See Firebase above.');
    t.fb.locked = false; // the rules were pasted and published
    await t.advance(40000);
    assert.match(await fbText(t.page), /^Connected/, 'did not try again after the rules were fixed');
  } finally { await t.close() }
});

test('opening the player from an older link without the database keeps using it', async () => {
  const t = await openPage({ code: NO_FB });
  try {
    await t.setFirebase(FB_HOST);
    await t.page.goto(t.url(`index.html?again=1#${NO_FB}`)); // like a Home Screen icon saved before
    await t.advance(2000);
    assert.match(await fbText(t.page), /^Connected/);
    assert.strictEqual(await t.page.inputValue('#code'), PAIRING);
  } finally { await t.close() }
});

test('the setup page from the QR code gives the Shortcut steps and pairs the controller', async () => {
  const t = await openPage();
  try {
    const s = await t.newPage();
    await s.goto(t.url('setup.html#' + PAIRING));
    assert.strictEqual(await s.inputValue('#url'), `https://${FB_HOST}/${TOPIC}.json`);
    assert.strictEqual(await s.inputValue('#val'), 'toggle.' + KEY);
    assert.match(await s.textContent('#how'), /POST/);
    assert.strictEqual(await s.evaluate(() => localStorage.getItem('fb')), FB_HOST);
    assert.ok((await s.getAttribute('#open', 'href')).endsWith('#' + PAIRING));
    await s.goto(t.url('setup.html#' + NO_FB)); // a pairing with no database
    await s.reload();
    assert.strictEqual(await s.isVisible('#ok'), false);
    assert.match(await s.textContent('#noFb'), /set up Firebase/);
  } finally { await t.close() }
});

test('a controller paired without a database says so', async () => {
  const t = await openPage({ role: 'controller', query: '?as=controller', code: NO_FB });
  try {
    await t.advance(1000);
    assert.strictEqual(await t.page.isVisible('#noFb'), true);
    assert.strictEqual(await t.page.isVisible('#cmdBox'), false);
    await t.page.click('#test');
    assert.match(await t.page.textContent('#cstt'), /no Firebase database/);
    assert.deepStrictEqual(t.fb.posts, []);
  } finally { await t.close() }
});

test("the setup guide's rules are the ones the player's button copies", async () => {
  const t = await openPage();
  try {
    await t.page.evaluate(() => { navigator.clipboard.writeText = x => { window.__copied = x; return Promise.resolve() } });
    await t.page.evaluate(() => document.getElementById('remBtn').click());
    await t.page.click('#fbRules');
    const copied = await t.page.evaluate(() => window.__copied);
    const g = await t.newPage();
    await g.goto(t.url('firebase.html'));
    assert.strictEqual(await g.inputValue('#rules'), copied);
    assert.deepStrictEqual(Object.keys(JSON.parse(copied).rules), ['$channel']);
  } finally { await t.close() }
});
