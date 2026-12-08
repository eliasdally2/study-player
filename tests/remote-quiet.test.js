// Commands from the remote act without showing anything on the player: no controls, no seek bar and no
// message, so nothing covers text in the video. A pause from anywhere else still shows the controls.
// Run from the repository folder: node --test   (needs Node 22 and Playwright with Chromium)
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { openPage } = require('./fake-ntfy');

const shown = t => t.page.evaluate(() => ({
  controls: !document.getElementById('app').classList.contains('off'),
  message: document.getElementById('flash').classList.contains('on'),
}));
const video = t => t.page.evaluate(() => { const v = document.getElementById('v'); return { paused: v.paused, time: v.currentTime, rate: v.playbackRate } });

async function playing(t) { // open a video the way a person does, then wait until the controls have hidden
  await t.page.setInputFiles('#file', path.join(__dirname, 'clip.webm'));
  await t.page.waitForFunction(() => { const v = document.getElementById('v'); return v.readyState >= 2 && !v.paused });
  await t.advance(5000);
  assert.deepStrictEqual(await shown(t), { controls: false, message: false }, 'the controls did not hide before the test');
}

test('pausing from the remote shows nothing on the player', async () => {
  const t = await openPage();
  try {
    await playing(t);
    await t.fake.shortcut('pause');
    await t.advance(1000);
    assert.strictEqual((await video(t)).paused, true, 'the remote did not pause the video');
    assert.deepStrictEqual(await shown(t), { controls: false, message: false });
  } finally { await t.close() }
});

test('every remote command acts without showing anything', async () => {
  const t = await openPage();
  try {
    await playing(t);
    const expect = {
      toggle: (b, a) => a.paused !== b.paused,
      back5: (b, a) => a.time < b.time,
      fwd5: (b, a) => a.time > b.time,
      faster: (b, a) => a.rate > b.rate,
      slower: (b, a) => a.rate < b.rate,
      play: (b, a) => !a.paused,
      pause: (b, a) => a.paused,
    };
    for (const c of ['toggle', 'toggle', 'fwd5', 'back5', 'faster', 'slower', 'pause', 'play']) {
      const before = await video(t);
      await t.fake.shortcut(c);
      await t.advance(1000);
      const after = await video(t);
      assert.ok(expect[c](before, after), c + ' did nothing: ' + JSON.stringify({ before, after }));
      assert.deepStrictEqual(await shown(t), { controls: false, message: false }, 'shown after ' + c);
    }
  } finally { await t.close() }
});

test('a pause that does not come from the remote still shows the controls', async () => {
  const t = await openPage();
  try {
    await playing(t);
    await t.fake.shortcut('fwd5'); // a remote command just before must not hide this pause
    await t.advance(1000);
    await t.page.evaluate(() => document.getElementById('v').pause()); // e.g. the lock screen or headphones
    await t.advance(500);
    assert.strictEqual((await shown(t)).controls, true);
  } finally { await t.close() }
});
