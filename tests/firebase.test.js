// Firebase Realtime Database as the relay for commands: the user's own free database, with no daily message limit.
// The player keeps listening on ntfy too, so an older ntfy Shortcut still works as a backup.
// Run from the repository folder: node --test   (needs Node 22 and Playwright with Chromium)
const { test } = require('node:test');
const assert = require('node:assert');
const { openPage, TOPIC, KEY, FB_HOST } = require('./fake-ntfy');

const WITH_FB = `${TOPIC}.${KEY}@${FB_HOST}`;
const remoteWorking = async p => (await p.getAttribute('#pStat', 'aria-label')) === 'Remote working';
const fbText = p => p.textContent('#fbTxt');

test('setting up Firebase in the Remote panel connects to it and puts it in the pairing', async () => {
  const t = await openPage();
  try {
    assert.match(await fbText(t.page), /Not set up/);
    await t.setFirebase('https://' + FB_HOST + '/');
    assert.match(await fbText(t.page), /Connected/);
    assert.strictEqual(await t.page.inputValue('#code'), WITH_FB, 'the pairing code has no Firebase address');
    assert.strictEqual(await t.page.getAttribute('#qr', 'data-url'), t.url('setup.html#' + WITH_FB), 'the QR code has no Firebase address');
    assert.ok((await t.page.evaluate(() => location.hash)).endsWith('@' + FB_HOST), 'the page address has no Firebase address');
    await t.setFirebase(''); // an empty address stops using Firebase
    assert.match(await fbText(t.page), /Not set up/);
    assert.strictEqual(await t.page.inputValue('#code'), `${TOPIC}.${KEY}`);
    assert.deepStrictEqual(t.fake.published, [], 'published on ntfy');
  } finally { await t.close() }
});

test('a Shortcut press through Firebase reaches the player, and is deleted from the database after it', async () => {
  const t = await openPage({ code: WITH_FB });
  try {
    assert.match(await fbText(t.page), /Connected/);
    assert.strictEqual(await remoteWorking(t.page), false);
    await t.fb.shortcut('toggle');
    await t.advance(1000);
    assert.strictEqual(await remoteWorking(t.page), true, 'the command did not arrive');
    assert.strictEqual(t.fb.messages().length, 1);
    await t.advance(21000);
    assert.deepStrictEqual(t.fb.messages(), [], 'the command was left in the database');
    assert.deepStrictEqual(t.fake.published, [], 'published on ntfy');
  } finally { await t.close() }
});

test('messages this device sends go through Firebase, never through ntfy', async () => {
  const t = await openPage({ code: WITH_FB });
  try {
    await t.setOnePlayer(true); // claims the remote: one message
    assert.deepStrictEqual(t.fb.posts.map(b => b.replace(/-.*/, '')), ['claim']);
    assert.deepStrictEqual(t.fake.published, []);
  } finally { await t.close() }
});

test('commands left in the database from before the player opened are ignored and cleaned up', async () => {
  const t = await openPage({ code: WITH_FB, before: async ({ fb }) => { await fb.write(TOPIC, { c: 'toggle.' + KEY }, Date.now() - 5 * 60000) } });
  try {
    await t.advance(2000);
    assert.strictEqual(await remoteWorking(t.page), false, 'acted on an old command');
    assert.deepStrictEqual(t.fb.messages(), [], 'the old command was left in the database');
  } finally { await t.close() }
});

test("the controller's test goes through Firebase, and its panel shows the Firebase Shortcut steps", async () => {
  const t = await openPage({ code: WITH_FB });
  try {
    const c = await t.openController(WITH_FB);
    await c.waitForFunction(() => document.getElementById('sheet').classList.contains('on'));
    await c.waitForFunction(() => /Connected/.test(document.getElementById('fbTxt').textContent), null, { timeout: 5000 });
    assert.strictEqual(await c.inputValue('#url'), `https://${FB_HOST}/${TOPIC}.json`);
    assert.strictEqual(await c.inputValue('#fbVal'), 'toggle.' + KEY);
    assert.ok(await c.isVisible('#fbHow'), 'the steps for the Firebase Shortcut are hidden');
    await c.click('#test');
    await c.waitForFunction(() => document.getElementById('cdot').className === 'sdot ok', null, { timeout: 5000 });
    assert.deepStrictEqual(t.fb.posts.map(b => b.replace(/-.*/, '')), ['ping', 'pong']);
    assert.deepStrictEqual(t.fake.published, []);
    assert.match(await t.page.textContent('#stt'), /^Last command: test from the controller, through Firebase/);
  } finally { await t.close() }
});

test('the setup page from the QR code gives the Firebase Shortcut steps and pairs the controller with Firebase', async () => {
  const t = await openPage();
  try {
    const s = await t.newPage();
    await s.goto(t.url('setup.html#' + WITH_FB));
    assert.strictEqual(await s.inputValue('#url'), `https://${FB_HOST}/${TOPIC}.json`);
    assert.strictEqual(await s.inputValue('#val'), 'toggle.' + KEY);
    assert.match(await s.textContent('#how'), /POST/);
    assert.strictEqual(await s.evaluate(() => localStorage.getItem('fb')), FB_HOST);
    assert.ok((await s.getAttribute('#open', 'href')).endsWith('#' + WITH_FB));
    await s.goto(t.url('setup.html#' + TOPIC + '.' + KEY)); // a QR code without Firebase: ntfy, as before
    await s.reload();
    assert.strictEqual(await s.inputValue('#url'), `https://ntfy.sh/${TOPIC}/publish?message=toggle.${KEY}`);
    assert.strictEqual(await s.isVisible('#how'), false);
    assert.strictEqual(await s.evaluate(() => localStorage.getItem('fb')), '');
  } finally { await t.close() }
});

test('a wrong address, a missing database or missing rules are explained, and fixing the rules is noticed', async () => {
  const t = await openPage();
  try {
    await t.setFirebase('https://example.com/abc');
    assert.match(await fbText(t.page), /not a Firebase database address/i);
    assert.strictEqual(await t.page.inputValue('#code'), `${TOPIC}.${KEY}`, 'a wrong address was saved');
    await t.setFirebase('https://studyplay-missing-default-rtdb.firebaseio.com');
    assert.match(await fbText(t.page), /No Firebase database at this address/);
    t.fb.locked = true; // the database is still in locked mode
    await t.setFirebase(FB_HOST);
    assert.match(await fbText(t.page), /rules/);
    t.fb.locked = false; // the rules were pasted and published
    await t.advance(40000);
    assert.match(await fbText(t.page), /Connected/, 'did not try again after the rules were fixed');
  } finally { await t.close() }
});

test('a Firebase link that goes silent is reopened, and the ntfy Shortcut still works as a backup', async () => {
  const t = await openPage({ code: WITH_FB });
  try {
    const before = t.fb.streams;
    await t.advance(5 * 60000);
    assert.strictEqual(t.fb.streams, before, 'reopened a link that Firebase kept alive');
    t.fb.silent = true; // network dropped without the link noticing: no more keep-alives
    await t.advance(3 * 60000);
    assert.ok(t.fb.streams >= before + 2, 'did not notice the silent link; links opened: ' + t.fb.streams);
    await t.fake.shortcut('toggle'); // the old ntfy Shortcut
    await t.advance(1000);
    assert.strictEqual(await remoteWorking(t.page), true);
    assert.deepStrictEqual(t.fake.published, []);
  } finally { await t.close() }
});

test('opening the player from an older link without the Firebase address keeps using Firebase', async () => {
  const t = await openPage();
  try {
    await t.setFirebase(FB_HOST);
    await t.page.goto(t.url(`index.html?again=1#${TOPIC}.${KEY}`)); // like a Home Screen icon saved before
    await t.advance(2000);
    assert.match(await fbText(t.page), /Connected/);
    assert.strictEqual(await t.page.inputValue('#code'), WITH_FB);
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

test('the Remote panel says whether each Shortcut press came through Firebase or ntfy', async () => {
  const t = await openPage({ code: WITH_FB });
  try {
    const stt = () => t.page.textContent('#stt');
    const warned = () => t.page.evaluate(() => document.getElementById('stt').classList.contains('warn'));
    await t.fb.shortcut('pause');
    await t.advance(1000);
    assert.match(await stt(), /^Last command: pause, through Firebase at \d/);
    assert.strictEqual(await warned(), false);
    await t.fake.shortcut('toggle'); // a Shortcut still set up with the ntfy URL
    await t.advance(1000);
    assert.match(await stt(), /^Last command: toggle, through ntfy\.sh at \d.*Your Shortcut still uses ntfy\.sh/);
    assert.strictEqual(await warned(), true, 'the ntfy Shortcut is not flagged although Firebase is set up');
    assert.match(await t.page.textContent('#qMine'), /received 2 since it opened: 1 through Firebase and 1 through ntfy\.sh/);
    await t.fb.shortcut('play');
    await t.advance(1000);
    assert.match(await stt(), /^Last command: play, through Firebase/);
    assert.strictEqual(await warned(), false);
  } finally { await t.close() }
});

test('without Firebase, a Shortcut press is shown as coming through ntfy, with no warning', async () => {
  const t = await openPage();
  try {
    await t.fake.shortcut('fwd5');
    await t.advance(1000);
    assert.match(await t.page.textContent('#stt'), /^Last command: fwd5, through ntfy\.sh at \d[^.]*\.$/);
    assert.strictEqual(await t.page.evaluate(() => document.getElementById('stt').classList.contains('warn')), false);
    assert.match(await t.page.textContent('#qMine'), /received 1 since it opened\.$/);
  } finally { await t.close() }
});
