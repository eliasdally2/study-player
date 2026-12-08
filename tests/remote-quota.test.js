// Regression tests for the ntfy remote. ntfy.sh allows 250 published messages a day per network
// address, so the player must not publish messages by itself: the remote sends the commands.
// Run from the repository folder: node --test   (needs Node 22 and Playwright with Chromium)
// The harness (a fake ntfy that behaves like the real one) is in fake-ntfy.js.
const { test } = require('node:test');
const assert = require('node:assert');
const { openPage, KEY, LIMIT } = require('./fake-ntfy');

// remote commands show nothing on the player; the Remote panel's status says one arrived
const remoteWorking = async t => (await t.page.getAttribute('#pStat', 'aria-label')) === 'Remote working';

test('an idle player on screen publishes nothing for an hour', async () => {
  const t = await openPage();
  try {
    await t.advance(60 * 60 * 1000);
    assert.deepStrictEqual(t.fake.published, [], 'messages published in one idle hour');
    assert.strictEqual(t.fake.connections, 1, 'the link was reopened although ntfy kept it alive');
  } finally { await t.close() }
});

test('a Shortcut command still reaches the player after an idle hour', async () => {
  const t = await openPage();
  try {
    await t.advance(60 * 60 * 1000);
    assert.strictEqual(await remoteWorking(t), false);
    await t.fake.shortcut('toggle');
    await t.advance(1000);
    assert.strictEqual(await remoteWorking(t), true, 'the command did not arrive');
  } finally { await t.close() }
});

test('a link that goes silent is reopened within about a minute, without publishing', async () => {
  const t = await openPage();
  try {
    t.fake.silent = true; // network dropped without the socket noticing: no more keepalives
    await t.advance(3 * 60 * 1000);
    assert.ok(t.fake.connections >= 3, 'the player did not notice the silent link; connections: ' + t.fake.connections);
    assert.deepStrictEqual(t.fake.published, [], 'reconnecting published messages');
  } finally { await t.close() }
});

test('by default, opening the player or bringing it back to the front sends nothing', async () => {
  const t = await openPage();
  try {
    await t.background(); await t.advance(10000); await t.foreground(); await t.advance(10000);
    await t.page.evaluate(() => document.getElementById('useHere').click());
    await t.advance(5000);
    assert.deepStrictEqual(t.fake.published, []);
  } finally { await t.close() }
});

test("by default, another player's claim does not pause this one", async () => {
  const t = await openPage();
  try {
    await t.fake.deliver('claim-otherplayer.' + KEY);
    await t.advance(2000);
    assert.strictEqual(await t.page.evaluate(() => document.getElementById('standby').classList.contains('on')), false);
    assert.strictEqual(await remoteWorking(t), false);
    await t.fake.shortcut('toggle');
    await t.advance(1000);
    assert.strictEqual(await remoteWorking(t), true, 'stopped following the remote');
  } finally { await t.close() }
});

test('with "One player at a time" on, turning it on and coming back to the player each claim the remote', async () => {
  const t = await openPage();
  try {
    await t.setOnePlayer(true);
    assert.strictEqual(t.claims(), 1, 'turning the switch on did not claim: ' + JSON.stringify(t.fake.published));
    await t.background(); await t.advance(10000); await t.foreground(); await t.advance(10000);
    assert.strictEqual(t.claims(), 2, 'claims: ' + JSON.stringify(t.fake.published));
  } finally { await t.close() }
});

test('with "One player at a time" on, another player takes over; with it off again, claims are ignored', async () => {
  const t = await openPage();
  try {
    await t.setOnePlayer(true);
    await t.fake.deliver('claim-otherplayer.' + KEY);
    await t.advance(2000);
    const standby = () => t.page.evaluate(() => document.getElementById('standby').classList.contains('on'));
    assert.strictEqual(await standby(), true, 'did not pause for the newer player');
    await t.page.click('#useHere'); // what a person taps on the paused player
    await t.advance(2000);
    assert.strictEqual(await standby(), false);
    assert.strictEqual(t.claims(), 2, 'taking the remote back did not claim it');
    await t.setOnePlayer(false);
    await t.fake.deliver('claim-otherplayer.' + KEY);
    await t.advance(2000);
    assert.strictEqual(await standby(), false, 'paused for another player with the switch off');
    await t.fake.shortcut('toggle');
    await t.advance(1000);
    assert.strictEqual(await remoteWorking(t), true, 'the command did not arrive');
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
    assert.deepStrictEqual(t.fake.published.map(b => b.replace(/-.*/, '')), ['ping', 'pong']);
  } finally { await t.close() }
});

test("the controller's test says when ntfy's daily limit is used up", async () => {
  const t = await openPage({ role: 'controller', query: '?as=controller' });
  try {
    (await t.fake.counter()).used = LIMIT;
    await t.page.click('#test');
    await t.advance(10000); // longer than the 8 s wait for the player's answer
    const msg = await t.page.textContent('#cstt');
    assert.match(msg, /daily limit/i);
    assert.match(msg, /resets/i);
  } finally { await t.close() }
});
