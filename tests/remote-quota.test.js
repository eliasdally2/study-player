// Regression tests for the ntfy remote. ntfy.sh allows 250 published messages a day per network
// address, so the player must not publish messages by itself while it sits idle.
// Run from the repository folder: node --test   (needs Node 22 and Playwright with Chromium)
// The harness (a fake ntfy that behaves like the real one) is in fake-ntfy.js.
const { test } = require('node:test');
const assert = require('node:assert');
const { openPage, KEY, LIMIT } = require('./fake-ntfy');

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
    await t.fake.shortcut('toggle');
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
    await t.background();
    await t.advance(10000);
    await t.foreground();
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
    (await t.fake.counter()).used = LIMIT;
    await t.page.click('#test');
    await t.advance(10000); // longer than the 8 s wait for the player's answer
    const msg = await t.page.textContent('#cstt');
    assert.match(msg, /daily limit/i);
    assert.match(msg, /resets/i);
  } finally { await t.close() }
});
