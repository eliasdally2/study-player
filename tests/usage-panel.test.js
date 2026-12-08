// The Remote panel shows ntfy's message count for the network the device is on, live while the panel
// is open, and explains what changed. Reading the count (ntfy.sh/v1/account) publishes nothing.
// Run from the repository folder: node --test   (needs Node 22 and Playwright with Chromium)
const { test } = require('node:test');
const assert = require('node:assert');
const { openPage, KEY, LIMIT } = require('./fake-ntfy');

const openPanel = t => t.page.evaluate(() => document.getElementById('remBtn').click());
const text = (t, sel) => t.page.textContent(sel);
const log = t => t.page.$$eval('#qLog li', lis => lis.map(li => li.textContent));

test('the Remote panel shows how many ntfy messages this network has used today', async () => {
  const t = await openPage();
  try {
    (await t.fake.counter()).used += 12; // 12 sent earlier today
    await openPanel(t);
    await t.advance(2000);
    assert.strictEqual(await text(t, '#qNum'), '12 / 250');
    assert.match(await text(t, '#qTxt'), /^238 left · resets .*\d\d:\d\d.* · checked /);
    assert.match(await text(t, '#qMine'), /This device has sent 0 messages and received 0 since it opened/);
    assert.deepStrictEqual(t.fake.published, [], 'checking the count published something');
  } finally { await t.close() }
});

test("the count updates while the panel is open, and the Shortcut's presses are told apart", async () => {
  const t = await openPage();
  try {
    await openPanel(t);
    await t.advance(2000);
    for (let i = 0; i < 3; i++) await t.fake.shortcut('toggle');
    await t.advance(12000);
    assert.strictEqual(await text(t, '#qNum'), '3 / 250');
    assert.match((await log(t))[0], /\+3 from another device on this channel, such as your Shortcut/);
    assert.match(await text(t, '#qMine'), /sent 0 messages and received 3 since/);
    await t.page.click('#close'); // Settings is behind the Remote panel
    await t.setOnePlayer(true); // turning it on claims the remote: 1 message from this device
    await openPanel(t);
    await t.advance(3000);
    assert.strictEqual(await text(t, '#qNum'), '4 / 250');
    assert.match((await log(t))[0], /\+1 from this device/);
    assert.match(await text(t, '#qMine'), /sent 1 message and received 3 since/, 'its own message came back and was counted as received');
  } finally { await t.close() }
});

test("another ntfy.sh server's lower count does not move the number back or log a change", async () => {
  const t = await openPage();
  try {
    (await t.fake.counter()).used = 5;
    await openPanel(t);
    await t.advance(2000);
    assert.strictEqual(await text(t, '#qNum'), '5 / 250');
    t.fake.otherServers = [2, 5, 2, 0]; // the next reads are answered by servers that counted less
    for (let i = 0; i < 4; i++) { await t.advance(10000); assert.strictEqual(await text(t, '#qNum'), '5 / 250', 'moved back on read ' + (i + 1)) }
    assert.deepStrictEqual(await log(t), [], 'logged a change that did not happen');
    t.fake.otherServers = [8]; // a server that counted more, with no message seen on the channel
    await t.advance(10000);
    assert.strictEqual(await text(t, '#qNum'), '8 / 250');
    assert.match((await log(t))[0], /\+3 not seen on this channel: another app on this network, or the count of another ntfy\.sh server/);
  } finally { await t.close() }
});

test("below 25 the panel explains that ntfy.sh's servers count separately", async () => {
  const t = await openPage();
  try {
    (await t.fake.counter()).used = 5;
    await openPanel(t);
    await t.advance(2000);
    assert.match(await text(t, '#qSrv'), /Below 25, ntfy\.sh’s servers each keep their own count/);
    (await t.fake.counter()).used = 30;
    await t.advance(12000);
    assert.strictEqual(await text(t, '#qSrv'), '');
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
    assert.match(await text(t, '#qMine'), /This device has sent 0 messages and received 0 since it opened/);
  } finally { await t.close() }
});

test('the received count goes up as soon as a message arrives, whatever it is', async () => {
  const t = await openPage();
  try {
    await openPanel(t);
    await t.advance(2000);
    await t.fake.shortcut('pause');
    await t.advance(1000); // well before the next check of ntfy's count
    assert.match(await text(t, '#qMine'), /received 1 since/);
    await t.fake.deliver('claim-otherplayer.' + KEY); // another player's message, ignored but still received
    await t.fake.deliver('toggle.wrongpassword123456');
    await t.advance(1000);
    assert.match(await text(t, '#qMine'), /received 3 since/);
    assert.deepStrictEqual(t.fake.published, []);
  } finally { await t.close() }
});
