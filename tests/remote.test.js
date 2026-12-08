// The remote over Firebase: the Shortcut's commands reach the player, the player sends nothing by itself, links that
// go silent are reopened, messages are cleaned up, and the controller's test is answered.
// Run from the repository folder: node --test   (needs Node 22 and Playwright with Chromium)
const { test } = require('node:test');
const assert = require('node:assert');
const { openPage, TOPIC, KEY } = require('./harness');

const remoteWorking = async p => (await p.getAttribute('#pStat', 'aria-label')) === 'Remote working';
const standby = t => t.page.evaluate(() => document.getElementById('standby').classList.contains('on'));

test('an idle player on screen sends nothing and keeps one link open for an hour', async () => {
  const t = await openPage();
  try {
    assert.match(await t.page.textContent('#fbTxt'), /Connected/);
    await t.advance(60 * 60 * 1000);
    assert.deepStrictEqual(t.fb.posts, [], 'messages sent in one idle hour');
    assert.strictEqual(t.fb.streams, 1, 'the link was reopened although Firebase kept it alive');
  } finally { await t.close() }
});

test('a Shortcut press reaches the player after an idle hour, and is deleted from the database after it', async () => {
  const t = await openPage();
  try {
    await t.advance(60 * 60 * 1000);
    assert.strictEqual(await remoteWorking(t.page), false);
    await t.fb.shortcut('pause');
    await t.advance(1000);
    assert.strictEqual(await remoteWorking(t.page), true, 'the command did not arrive');
    assert.match(await t.page.textContent('#stt'), /^Last command: pause at \d[^.]*\.$/);
    assert.match(await t.page.textContent('#qMine'), /This device has sent 0 messages and received 1 since it opened\./);
    assert.strictEqual(t.fb.messages().length, 1);
    await t.advance(21000);
    assert.deepStrictEqual(t.fb.messages(), [], 'the command was left in the database');
  } finally { await t.close() }
});

test('a link that goes silent is reopened within about a minute and a half, without sending anything', async () => {
  const t = await openPage();
  try {
    t.fb.silent = true; // network dropped without the link noticing: no more keep-alives
    await t.advance(3 * 60 * 1000);
    assert.ok(t.fb.streams >= 3, 'the player did not notice the silent link; links opened: ' + t.fb.streams);
    assert.deepStrictEqual(t.fb.posts, []);
    t.fb.silent = false;
    await t.fb.shortcut('toggle');
    await t.advance(1000);
    assert.strictEqual(await remoteWorking(t.page), true);
  } finally { await t.close() }
});

test('commands left in the database from before the player opened are ignored and cleaned up', async () => {
  const t = await openPage({ before: async ({ fb }) => { await fb.write(TOPIC, { c: 'toggle.' + KEY }, Date.now() - 5 * 60000) } });
  try {
    await t.advance(2000);
    assert.strictEqual(await remoteWorking(t.page), false, 'acted on an old command');
    assert.deepStrictEqual(t.fb.messages(), [], 'the old command was left in the database');
  } finally { await t.close() }
});

test('by default, opening the player or bringing it back to the front sends nothing', async () => {
  const t = await openPage();
  try {
    await t.background(); await t.advance(10000); await t.foreground(); await t.advance(10000);
    await t.page.evaluate(() => document.getElementById('useHere').click());
    await t.advance(5000);
    assert.deepStrictEqual(t.fb.posts, []);
  } finally { await t.close() }
});

test("by default, another player's claim does not pause this one", async () => {
  const t = await openPage();
  try {
    await t.fb.deliver('claim-otherplayer.' + KEY);
    await t.advance(2000);
    assert.strictEqual(await standby(t), false);
    assert.strictEqual(await remoteWorking(t.page), false);
    await t.fb.shortcut('toggle');
    await t.advance(1000);
    assert.strictEqual(await remoteWorking(t.page), true, 'stopped following the remote');
  } finally { await t.close() }
});

test('with "One player at a time" on, turning it on and coming back to the player each claim the remote', async () => {
  const t = await openPage();
  try {
    await t.setOnePlayer(true);
    assert.strictEqual(t.claims(), 1, 'turning the switch on did not claim: ' + JSON.stringify(t.fb.posts));
    await t.background(); await t.advance(10000); await t.foreground(); await t.advance(10000);
    assert.strictEqual(t.claims(), 2, 'claims: ' + JSON.stringify(t.fb.posts));
  } finally { await t.close() }
});

test('with "One player at a time" on, another player takes over; with it off again, claims are ignored', async () => {
  const t = await openPage();
  try {
    await t.setOnePlayer(true);
    await t.fb.deliver('claim-otherplayer.' + KEY);
    await t.advance(2000);
    assert.strictEqual(await standby(t), true, 'did not pause for the newer player');
    await t.page.click('#useHere'); // what a person taps on the paused player
    await t.advance(2000);
    assert.strictEqual(await standby(t), false);
    assert.strictEqual(t.claims(), 2, 'taking the remote back did not claim it');
    await t.setOnePlayer(false);
    await t.fb.deliver('claim-otherplayer.' + KEY);
    await t.advance(2000);
    assert.strictEqual(await standby(t), false, 'paused for another player with the switch off');
    await t.fb.shortcut('toggle');
    await t.advance(1000);
    assert.strictEqual(await remoteWorking(t.page), true);
  } finally { await t.close() }
});

test("the controller's test is answered by the player, and its panel gives the Shortcut steps", async () => {
  const t = await openPage();
  try {
    const c = await t.openController();
    await c.waitForFunction(() => document.getElementById('sheet').classList.contains('on'));
    await c.waitForFunction(() => /Connected/.test(document.getElementById('fbTxt').textContent), null, { timeout: 5000 });
    assert.strictEqual(await c.inputValue('#url'), `https://${require('./harness').FB_HOST}/${TOPIC}.json`);
    assert.strictEqual(await c.inputValue('#fbVal'), 'toggle.' + KEY);
    assert.ok(await c.isVisible('#fbHow'), 'the Shortcut steps are hidden');
    await c.click('#test');
    await c.waitForFunction(() => document.getElementById('cdot').className === 'sdot ok', null, { timeout: 5000 });
    assert.deepStrictEqual(t.fb.posts.map(b => b.replace(/-.*/, '')), ['ping', 'pong']);
    assert.match(await t.page.textContent('#stt'), /^Last command: test from the controller at /);
    assert.match(await c.textContent('#qMine'), /This device has sent 1 message and received 1 since it opened/);
  } finally { await t.close() }
});

test("the controller's test says when Firebase refuses the message", async () => {
  const t = await openPage({ role: 'controller', query: '?as=controller' });
  try {
    t.fb.locked = true;
    await t.page.click('#test');
    await t.advance(2000);
    assert.match(await t.page.textContent('#cstt'), /^Firebase refused the message: Permission denied\. Check the database rules\.$/);
  } finally { await t.close() }
});

test('the received count goes up as soon as a message arrives, whatever it is', async () => {
  const t = await openPage();
  try {
    await t.fb.shortcut('pause');
    await t.advance(1000);
    assert.match(await t.page.textContent('#qMine'), /received 1 since/);
    await t.fb.deliver('claim-otherplayer.' + KEY); // another player's message, ignored but still received
    await t.fb.deliver('toggle.wrongpassword123456');
    await t.advance(1000);
    assert.match(await t.page.textContent('#qMine'), /received 3 since/);
    assert.deepStrictEqual(t.fb.posts, []);
  } finally { await t.close() }
});
