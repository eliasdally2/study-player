// The Remote panel shows ntfy's message count for the network the device is on, live while the panel
// is open, and explains what changed. Reading the count (ntfy.sh/v1/account) publishes nothing.
// Run from the repository folder: node --test   (needs Node 22 and Playwright with Chromium)
const { test } = require('node:test');
const assert = require('node:assert');
const { openPage, LIMIT } = require('./fake-ntfy');

const openPanel = t => t.page.evaluate(() => document.getElementById('remBtn').click());
const text = (t, sel) => t.page.textContent(sel);
const log = t => t.page.$$eval('#qLog li', lis => lis.map(li => li.textContent));

test('the Remote panel shows how many ntfy messages this network has used today', async () => {
  const t = await openPage();
  try {
    (await t.fake.counter()).used += 12; // 12 sent earlier today, plus the player's claim when it opened
    await openPanel(t);
    await t.advance(2000);
    assert.strictEqual(await text(t, '#qNum'), '13 / 250');
    assert.match(await text(t, '#qTxt'), /^237 left · resets .*\d\d:\d\d.* · checked /);
    assert.match(await text(t, '#qMine'), /This device has sent 1 message since it opened/);
    assert.strictEqual(t.fake.published.length, 1, 'checking the count published something');
  } finally { await t.close() }
});

test("the count updates while the panel is open, and the Shortcut's presses are told apart", async () => {
  const t = await openPage();
  try {
    await openPanel(t);
    await t.advance(2000);
    for (let i = 0; i < 3; i++) await t.fake.shortcut('toggle');
    await t.advance(12000);
    assert.strictEqual(await text(t, '#qNum'), '4 / 250');
    assert.match((await log(t))[0], /\+3 from another device or app on this network/);
    await t.background(); await t.advance(5000); await t.foreground(); // coming back claims the remote: 1 message
    await t.advance(12000);
    assert.strictEqual(await text(t, '#qNum'), '5 / 250');
    assert.match((await log(t))[0], /\+1 from this device/);
    assert.match(await text(t, '#qMine'), /sent 2 messages/);
  } finally { await t.close() }
});

test('switching to another network address is explained, and a used-up count is flagged', async () => {
  const t = await openPage();
  try {
    await openPanel(t);
    await t.advance(2000);
    t.fake.address = 'hotspot';
    (await t.fake.counter()).used = LIMIT;
    await t.advance(12000);
    assert.strictEqual(await text(t, '#qNum'), '250 / 250');
    assert.match((await log(t))[0], /different network address/);
    assert.match(await text(t, '#qTxt'), /Used up · resets/);
    assert.match(await text(t, '#qWarn'), /refused/);
  } finally { await t.close() }
});

test('a new day is explained when the count starts again', async () => {
  const t = await openPage();
  try {
    const c = await t.fake.counter();
    c.used = 40; c.reset = Math.floor((await t.fake.now()) / 1000) + 20;
    await openPanel(t);
    await t.advance(2000);
    assert.strictEqual(await text(t, '#qNum'), '40 / 250');
    await t.advance(30000);
    assert.strictEqual(await text(t, '#qNum'), '0 / 250');
    assert.match((await log(t))[0], /New day/);
  } finally { await t.close() }
});

test('the count is only checked while the panel is open', async () => {
  const t = await openPage();
  try {
    await t.advance(60000);
    assert.strictEqual(t.fake.accountReads, 0, 'checked while the panel was closed');
    await openPanel(t);
    await t.advance(30000);
    assert.ok(t.fake.accountReads >= 3, 'not checked every 10 s while open: ' + t.fake.accountReads);
    await t.page.click('#close');
    const reads = t.fake.accountReads;
    await t.advance(5 * 60000);
    assert.strictEqual(t.fake.accountReads, reads, 'kept checking after the panel closed');
  } finally { await t.close() }
});

test('the controller shows the count for its own network too', async () => {
  const t = await openPage({ role: 'controller', query: '?as=controller' });
  try {
    (await t.fake.counter()).used = 7;
    await t.advance(12000); // the controller's panel opens by itself; the next check is within 10 s
    assert.strictEqual(await text(t, '#qNum'), '7 / 250');
    assert.match(await text(t, '#qMine'), /This device has sent 0 messages since it opened/);
  } finally { await t.close() }
});
