// Picking up where you stopped, seeing what is opening, and moving on to the next video.
// A video stopped partway asks Resume or Start over (or resumes, or starts over, as Settings say). Resuming goes back
// 3 s; a stop in the first 10 s starts over; a stop in the last 10 s counts as watched. The remote answers the
// question without showing anything.
// Run from the repository folder: node --test   (needs Node 22 and Playwright with Chromium)
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { openPage, PAIRING } = require('./harness');

const CLIP = path.join(__dirname, 'clip.webm'); // 30 s
const MKV = path.join(__dirname, 'Some.Show.S01E02.1080p.WEB-DL.x264.mkv');
const until = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 15000 });
const video = t => t.page.evaluate(() => { const v = document.getElementById('v'); return { paused: v.paused, time: v.currentTime } });
const asked = t => t.page.evaluate(() => !document.getElementById('resume').hidden);
const saved = (t, k) => t.page.evaluate(k => localStorage.getItem('pos:' + k), k);

async function stoppedAt(t, k, p, { d = '30.008', daysAgo = 2 } = {}) { // a video watched before, up to p seconds
  await t.page.evaluate(([k, p, d, ago]) => {
    localStorage.setItem('pos:' + k, String(p));
    if (d) localStorage.setItem('dur:' + k, d); else localStorage.removeItem('dur:' + k);
    localStorage.setItem('seen:' + k, String(Date.now() - ago * 86400e3));
  }, [k, p, d, daysAgo]);
}
const setting = (t, id, value) => t.page.evaluate(([id, value]) => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('change')) }, [id, value]);
async function open(t, file = CLIP) {
  await t.page.setInputFiles('#file', file);
  await until(t, () => document.getElementById('v').readyState >= 1);
}

test('a video stopped partway asks, and Resume plays from 3 seconds before the spot', async () => {
  const t = await openPage();
  try {
    await stoppedAt(t, 'clip.webm', 20);
    await open(t);
    await until(t, () => !document.getElementById('resume').hidden);
    assert.strictEqual(await t.page.textContent('#rsTxt'), 'You stopped at 0:20 of 0:30 · 2 days ago');
    assert.strictEqual(await t.page.textContent('#rsGo'), 'Resume');
    assert.strictEqual(await t.page.textContent('#rsOver'), 'Start over');
    await until(t, () => Math.abs(document.getElementById('v').currentTime - 17) < 0.3);
    assert.strictEqual((await video(t)).paused, true, 'it played before an answer');
    await t.page.click('#rsGo');
    await until(t, () => { const v = document.getElementById('v'); return !v.paused && v.currentTime > 17.2 });
    assert.strictEqual(await asked(t), false);
    assert.ok((await video(t)).time < 19.5);
  } finally { await t.close() }
});

test('Start over plays from the beginning', async () => {
  const t = await openPage();
  try {
    await stoppedAt(t, 'clip.webm', 20);
    await open(t);
    await until(t, () => !document.getElementById('resume').hidden);
    await t.page.click('#rsOver');
    await until(t, () => { const v = document.getElementById('v'); return !v.paused && v.currentTime > 0.2 });
    assert.ok((await video(t)).time < 3);
    assert.strictEqual(await asked(t), false);
  } finally { await t.close() }
});

test('leaving a video while it asks keeps its saved spot, even with an unknown length', async () => {
  const t = await openPage();
  try {
    await stoppedAt(t, 'clip.webm', 20, { d: '' });
    await open(t);
    await until(t, () => !document.getElementById('resume').hidden);
    await until(t, () => Math.abs(document.getElementById('v').currentTime - 17) < 0.3);
    assert.strictEqual(await t.page.textContent('#rsTxt'), 'You stopped at 0:20 of 0:30 · 2 days ago', 'the length was not filled in');
    await t.page.waitForTimeout(800);
    assert.strictEqual(await saved(t, 'clip.webm'), '20');
    await open(t, MKV);
    await t.page.waitForTimeout(800);
    assert.strictEqual(await saved(t, 'clip.webm'), '20');
    await open(t);
    await until(t, () => !document.getElementById('resume').hidden);
    assert.match(await t.page.textContent('#rsTxt'), /^You stopped at 0:20 /);
  } finally { await t.close() }
});

test('with "Resume automatically" it resumes 3 seconds before the spot without asking', async () => {
  const t = await openPage();
  try {
    await setting(t, 's_resumeMode', 'auto');
    await stoppedAt(t, 'clip.webm', 20);
    await open(t);
    await until(t, () => { const v = document.getElementById('v'); return !v.paused && v.currentTime > 17.1 });
    assert.ok((await video(t)).time < 19.5);
    assert.strictEqual(await asked(t), false);
    assert.strictEqual(await t.page.textContent('#flash'), 'Resumed at 0:20');
  } finally { await t.close() }
});

test('with "Start from the beginning" it plays from 0', async () => {
  const t = await openPage();
  try {
    await setting(t, 's_resumeMode', 'start');
    await stoppedAt(t, 'clip.webm', 20);
    await open(t);
    await until(t, () => { const v = document.getElementById('v'); return !v.paused && v.currentTime > 0.2 });
    assert.ok((await video(t)).time < 3);
    assert.strictEqual(await asked(t), false);
  } finally { await t.close() }
});

test('the old "Resume each video where I stopped" turned off becomes "Start from the beginning"', async () => {
  const old = Buffer.from(JSON.stringify({ resume: false })).toString('base64url');
  const t = await openPage({ code: PAIRING + '~' + old });
  try {
    assert.strictEqual(await t.page.inputValue('#s_resumeMode'), 'start');
    assert.deepStrictEqual(await t.page.$$eval('#s_resumeMode option', os => os.map(o => o.textContent)), ['Ask me', 'Resume automatically', 'Start from the beginning']);
    assert.strictEqual(await t.page.$('#s_resume'), null, 'the old switch is still there');
  } finally { await t.close() }
});

test('a stop in the first or last 10 seconds starts from the beginning without asking', async () => {
  const t = await openPage();
  try {
    for (const p of [8, 25]) {
      await stoppedAt(t, 'clip.webm', p);
      await open(t);
      await until(t, () => { const v = document.getElementById('v'); return !v.paused && v.currentTime > 0.2 });
      assert.ok((await video(t)).time < 3, 'stopped at ' + p);
      assert.strictEqual(await asked(t), false, 'asked for a stop at ' + p);
    }
  } finally { await t.close() }
});

test('playing into the last 10 seconds counts as watched', async () => {
  const t = await openPage();
  try {
    await open(t);
    await until(t, () => !document.getElementById('v').paused);
    await t.page.evaluate(() => { document.getElementById('v').currentTime = 21 });
    await until(t, () => document.getElementById('v').currentTime > 21.3);
    await t.page.evaluate(() => document.getElementById('v').pause());
    await until(t, () => localStorage.getItem('pos:clip.webm') === '-1');
  } finally { await t.close() }
});

test('"Continue where you left off" resumes without asking', async () => {
  const t = await openPage();
  try {
    await stoppedAt(t, 'clip.webm', 20);
    await t.page.evaluate(() => localStorage.setItem('last', 'clip.webm'));
    await t.page.reload();
    const [chooser] = await Promise.all([t.page.waitForEvent('filechooser'), t.page.click('#cont')]);
    await chooser.setFiles(CLIP);
    await until(t, () => { const v = document.getElementById('v'); return !v.paused && v.currentTime > 17.1 });
    assert.strictEqual(await asked(t), false);
  } finally { await t.close() }
});

test('the remote’s play answers with Resume and shows nothing', async () => {
  const t = await openPage();
  try {
    await stoppedAt(t, 'clip.webm', 20);
    await open(t);
    await until(t, () => !document.getElementById('resume').hidden);
    await t.advance(5000);
    assert.strictEqual(await t.page.evaluate(() => document.getElementById('app').classList.contains('off')), true, 'the controls did not hide while asking');
    await t.fb.shortcut('play');
    await t.advance(1000);
    const st = await t.page.evaluate(() => ({ asked: !document.getElementById('resume').hidden, off: document.getElementById('app').classList.contains('off'), flash: document.getElementById('flash').classList.contains('on'), paused: document.getElementById('v').paused, time: document.getElementById('v').currentTime }));
    assert.deepStrictEqual({ ...st, time: st.time > 16.9 && st.time < 19.5 }, { asked: false, off: true, flash: false, paused: false, time: true });
  } finally { await t.close() }
});

// ---------- what shows while a video opens or waits for data ----------
const LIKE_SAFARI = () => { const c = HTMLMediaElement.prototype.canPlayType; HTMLMediaElement.prototype.canPlayType = function (x) { return /matroska|mp2t/.test(x) ? '' : c.call(this, x) } };
// what the screen shows at the moment the file is chosen, before anything has loaded
async function openingState(t, file) {
  await t.page.evaluate(() => document.getElementById('file').addEventListener('change', () => {
    const o = document.getElementById('opening'); window.__op = { shown: !!o && !o.hidden, text: o ? document.getElementById('opTxt').textContent : '', ready: document.getElementById('v').classList.contains('ready') };
  }));
  await t.page.setInputFiles('#file', file);
  return t.page.evaluate(() => window.__op);
}
const openingNow = t => t.page.evaluate(() => ({ shown: !document.getElementById('opening').hidden, ready: document.getElementById('v').classList.contains('ready') }));

test('while a video opens its name shows in its place, and the picture appears out of it', async () => {
  const t = await openPage();
  try {
    assert.deepStrictEqual(await openingState(t, CLIP), { shown: true, text: 'Opening clip', ready: false });
    await until(t, () => document.getElementById('v').readyState >= 2);
    await until(t, () => document.getElementById('opening').hidden);
    assert.deepStrictEqual(await openingNow(t), { shown: false, ready: true });
  } finally { await t.close() }
});

test('an MKV says it is being prepared, and a video that can’t play takes the placeholder away', async () => {
  const t = await openPage();
  try {
    await t.page.evaluate(LIKE_SAFARI);
    assert.deepStrictEqual(await openingState(t, MKV), { shown: true, text: 'Preparing Some.Show.S01E02.1080p.WEB-DL.x264', ready: false });
    await until(t, () => document.getElementById('v').readyState >= 2 && document.getElementById('opening').hidden);
    await t.page.setInputFiles('#file', path.join(__dirname, 'lecture.avi'));
    await until(t, () => !document.getElementById('err').hidden);
    assert.strictEqual((await openingNow(t)).shown, false);
  } finally { await t.close() }
});

test('waiting for data shows a spinner only after 0.6 s', async () => {
  const t = await openPage();
  try {
    await open(t);
    await until(t, () => !document.getElementById('v').paused && document.getElementById('v').readyState >= 3);
    const buf = () => t.page.evaluate(() => !document.getElementById('buffer').hidden);
    const fire = n => t.page.evaluate(n => document.getElementById('v').dispatchEvent(new Event(n)), n);
    const run = ms => t.page.clock.runFor(ms);
    await fire('waiting'); await run(300); await fire('playing'); await run(1000);
    assert.strictEqual(await buf(), false, 'a short wait showed the spinner');
    await fire('waiting'); await run(450);
    assert.strictEqual(await buf(), false, 'the spinner came before 0.6 s');
    await run(300);
    assert.strictEqual(await buf(), true, 'no spinner after 0.8 s of waiting');
    await fire('playing');
    assert.strictEqual(await buf(), false);
  } finally { await t.close() }
});

test('with Reduce Motion the wait is a still label that says what is being read', async () => {
  const t = await openPage();
  try {
    await t.page.emulateMedia({ reducedMotion: 'reduce' });
    await open(t);
    await until(t, () => document.getElementById('opening').hidden);
    await t.page.evaluate(() => document.getElementById('v').dispatchEvent(new Event('waiting')));
    await t.page.clock.runFor(800);
    const st = await t.page.evaluate(() => { const b = document.getElementById('buffer'); return { shown: !b.hidden, label: getComputedStyle(b.querySelector('.lbl')).display !== 'none' && b.querySelector('.lbl').textContent, spin: getComputedStyle(b.querySelector('.spin')).animationName } });
    assert.deepStrictEqual(st, { shown: true, label: 'Reading the video', spin: 'none' });
  } finally { await t.close() }
});

// ---------- Up next: the next video in the same course folder ----------
const fs = require('fs'), os = require('os');
function course() { // Course/Week 1/a.webm, Course/Week 1/b.webm, Course/Week 2/c.webm (30 s each)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-'));
  for (const [w, n] of [['Week 1', 'a'], ['Week 1', 'b'], ['Week 2', 'c']]) {
    fs.mkdirSync(path.join(dir, 'Course', w), { recursive: true });
    fs.copyFileSync(CLIP, path.join(dir, 'Course', w, n + '.webm'));
  }
  return { root: path.join(dir, 'Course'), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
async function playFromLibrary(t, folder, name) {
  if (!(await t.page.evaluate(() => document.getElementById('lib').classList.contains('on')))) await t.page.click('#libBtn');
  await t.page.click(`#flist .it.fold[data-f="${folder}"]`);
  const i = await t.page.evaluate(n => [...document.querySelectorAll('#vlist .it.vid')].find(b => b.querySelector('b').textContent === n).dataset.i, name);
  await t.page.click(`#vlist [data-i="${i}"]`);
  await until(t, n => document.getElementById('title').textContent === n && !document.getElementById('v').paused, name);
}
async function playToEnd(t) {
  await until(t, () => isFinite(document.getElementById('v').duration));
  await t.page.evaluate(() => { const v = document.getElementById('v'); v.currentTime = v.duration - 0.6 });
  await until(t, () => document.getElementById('v').ended);
}
const upNext = t => t.page.evaluate(() => ({ shown: !document.getElementById('upnext').hidden, txt: document.getElementById('unTxt').textContent, name: document.getElementById('unName').textContent }));
const title = t => t.page.textContent('#title');
async function withCourse(fn) {
  const c = course(), t = await openPage();
  try {
    await t.page.setInputFiles('#dir', c.root);
    await until(t, () => document.querySelector('#flist .it.fold'));
    await fn(t);
  } finally { await t.close(); c.done() }
}

test('when a video in a folder ends the next one is offered, and Play next opens it', () => withCourse(async t => {
  await playFromLibrary(t, 'Week 1', 'a');
  await playToEnd(t);
  await until(t, () => !document.getElementById('upnext').hidden);
  assert.deepStrictEqual(await upNext(t), { shown: true, txt: 'Up next', name: 'b' });
  assert.strictEqual(await t.page.textContent('#unGo'), 'Play next');
  assert.strictEqual(await t.page.textContent('#unStay'), 'Close');
  await t.page.click('#unGo');
  await until(t, () => document.getElementById('title').textContent === 'b' && !document.getElementById('v').paused);
  assert.strictEqual((await upNext(t)).shown, false);
}));

test('Close stays on the video that ended, and the last video of a folder offers nothing', () => withCourse(async t => {
  await playFromLibrary(t, 'Week 1', 'a');
  await playToEnd(t);
  await until(t, () => !document.getElementById('upnext').hidden);
  await t.page.click('#unStay');
  assert.strictEqual((await upNext(t)).shown, false);
  assert.strictEqual(await title(t), 'a');
  await playFromLibrary(t, 'Week 1', 'b');
  await playToEnd(t);
  await t.page.waitForTimeout(800);
  assert.strictEqual((await upNext(t)).shown, false, 'offered a video from another folder');
}));

test('"Play the next video automatically" counts down 5 s, and opening another video stops it', () => withCourse(async t => {
  await t.page.evaluate(() => { const el = document.getElementById('s_atEnd'); el.value = 'auto'; el.dispatchEvent(new Event('change')) });
  await playFromLibrary(t, 'Week 1', 'a');
  await playToEnd(t);
  await until(t, () => !document.getElementById('upnext').hidden);
  assert.strictEqual((await upNext(t)).txt, 'Up next in 5 s');
  await t.page.clock.runFor(2000);
  assert.strictEqual((await upNext(t)).txt, 'Up next in 3 s');
  await t.page.clock.runFor(3200);
  await until(t, () => document.getElementById('title').textContent === 'b');
  await playFromLibrary(t, 'Week 1', 'a');
  await playToEnd(t);
  await until(t, () => !document.getElementById('upnext').hidden);
  await playFromLibrary(t, 'Week 2', 'c');
  await t.page.clock.runFor(6000);
  assert.strictEqual(await title(t), 'c', 'the countdown went on after another video was opened');
}));

test('with "Stop" nothing is offered, and a single picked video offers nothing', () => withCourse(async t => {
  await t.page.evaluate(() => { const el = document.getElementById('s_atEnd'); el.value = 'stop'; el.dispatchEvent(new Event('change')) });
  assert.deepStrictEqual(await t.page.$$eval('#s_atEnd option', os => os.map(o => o.textContent)), ['Stop', 'Show the next video', 'Play the next video automatically']);
  await playFromLibrary(t, 'Week 1', 'a');
  await playToEnd(t);
  await t.page.waitForTimeout(800);
  assert.strictEqual((await upNext(t)).shown, false);
  await t.page.evaluate(() => { const el = document.getElementById('s_atEnd'); el.value = 'show'; el.dispatchEvent(new Event('change')) });
  await t.page.setInputFiles('#file', CLIP);
  await until(t, () => !document.getElementById('v').paused);
  await playToEnd(t);
  await t.page.waitForTimeout(800);
  assert.strictEqual((await upNext(t)).shown, false);
}));

test('the remote’s play while Up next shows opens the next video and shows nothing', () => withCourse(async t => {
  await playFromLibrary(t, 'Week 1', 'a');
  await playToEnd(t);
  await until(t, () => !document.getElementById('upnext').hidden);
  await t.fb.shortcut('play');
  await until(t, () => document.getElementById('title').textContent === 'b' && !document.getElementById('v').paused);
  const st = await t.page.evaluate(() => ({ up: !document.getElementById('upnext').hidden, off: document.getElementById('app').classList.contains('off'), flash: document.getElementById('flash').classList.contains('on') }));
  assert.deepStrictEqual(st, { up: false, off: true, flash: false });
}));

test('Settings show the resume and Up next choices without opening Advanced', async () => {
  const t = await openPage();
  try {
    await t.page.evaluate(() => document.getElementById('setBtn').click());
    await until(t, () => document.getElementById('setsheet').classList.contains('on'));
    const st = await t.page.evaluate(() => ({ advancedOpen: document.getElementById('adv').open,
      shown: ['s_resumeMode', 's_atEnd'].filter(id => document.getElementById(id).checkVisibility({ visibilityProperty: true })),
      group: document.getElementById('s_atEnd').closest('.sg').querySelector('h3') && document.getElementById('s_atEnd').closest('.sg').querySelector('h3').textContent }));
    assert.deepStrictEqual(st, { advancedOpen: false, shown: ['s_resumeMode', 's_atEnd'], group: 'Watching' });
  } finally { await t.close() }
});

test('Play next is the one filled button on the Up next card, like Resume on the resume card', async () => {
  const t = await openPage();
  try {
    const bg = await t.page.evaluate(() => Object.fromEntries(['unGo', 'unStay', 'rsGo', 'rsOver'].map(id => [id, getComputedStyle(document.getElementById(id)).backgroundColor])));
    assert.strictEqual(bg.unGo, bg.rsGo, 'Play next is not filled like Resume');
    assert.strictEqual(bg.unStay, bg.rsOver, 'Close does not look like Start over');
    assert.notStrictEqual(bg.unGo, bg.unStay);
  } finally { await t.close() }
});

test('while a video opens, the centre buttons stay out of the way of its name, and come back once it shows', async () => {
  const t = await openPage();
  try {
    await t.page.evaluate(() => document.getElementById('file').addEventListener('change', () => {
      window.__mid = getComputedStyle(document.getElementById('mid')).visibility }));
    await t.page.evaluate(() => new MutationObserver(() => { // while the frame fades out
      if (document.getElementById('opening').classList.contains('gone')) window.__midFade = getComputedStyle(document.getElementById('mid')).visibility
    }).observe(document.getElementById('opening'), { attributes: true, attributeFilter: ['class'] }));
    await t.page.setInputFiles('#file', MKV);
    assert.strictEqual(await t.page.evaluate(() => window.__mid), 'hidden');
    await until(t, () => window.__midFade);
    assert.strictEqual(await t.page.evaluate(() => window.__midFade), 'hidden', 'the buttons came back while the name was still fading');
    await until(t, () => document.getElementById('opening').hidden && document.getElementById('v').classList.contains('ready'));
    assert.strictEqual(await t.page.evaluate(() => getComputedStyle(document.getElementById('mid')).visibility), 'visible');
  } finally { await t.close() }
});

// ---------- found in the whole-branch review ----------
const MKV_NAME = path.basename(MKV), AVI = path.join(__dirname, 'lecture.avi');
const flashOn = t => t.page.evaluate(() => document.getElementById('flash').classList.contains('on'));
const uiOff = t => t.page.evaluate(() => document.getElementById('app').classList.contains('off'));
function folderOf(files) { // Course/Week 1/<name> for each [name, source]
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-'));
  fs.mkdirSync(path.join(dir, 'Course', 'Week 1'), { recursive: true });
  for (const [n, src] of files) fs.copyFileSync(src, path.join(dir, 'Course', 'Week 1', n));
  return { root: path.join(dir, 'Course'), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
async function slowRemux(t) { // remux.js arrives only when released, as on a slow connection
  let release; const gate = new Promise(r => { release = r });
  await t.page.route(/remux\.js/, async route => { await gate; await route.continue() });
  return release;
}

test('a video that can’t play shows why, not the resume card over the message', async () => {
  const t = await openPage();
  try {
    await stoppedAt(t, 'lecture.avi', 20, { d: '60' });
    await t.page.setInputFiles('#file', AVI);
    await until(t, () => !document.getElementById('err').hidden);
    assert.strictEqual(await asked(t), false);
  } finally { await t.close() }
});

test('the remote’s play on Up next resumes a partly watched next video, without asking and showing nothing', async () => {
  const c = folderOf([['a.webm', CLIP], ['b.webm', CLIP]]), t = await openPage();
  try {
    await stoppedAt(t, 'Course/Week 1/b.webm', 20);
    await t.page.setInputFiles('#dir', c.root);
    await until(t, () => document.querySelector('#flist .it.fold'));
    await playFromLibrary(t, 'Week 1', 'a');
    await playToEnd(t);
    await until(t, () => !document.getElementById('upnext').hidden);
    await t.fb.shortcut('play');
    await until(t, () => document.getElementById('title').textContent === 'b' && !document.getElementById('v').paused && document.getElementById('v').currentTime > 16);
    assert.deepStrictEqual({ asked: await asked(t), off: await uiOff(t), flash: await flashOn(t) }, { asked: false, off: true, flash: false });
    assert.ok(Math.abs((await video(t)).time - 17) < 1.5, 'not resumed 3 s before the spot');
  } finally { await t.close(); c.done() }
});

test('the remote’s play on Up next shows nothing when the next video is an MKV', async () => {
  const c = folderOf([['a.webm', CLIP], ['b.mkv', MKV]]), t = await openPage();
  try {
    await t.page.evaluate(LIKE_SAFARI);
    await t.page.setInputFiles('#dir', c.root);
    await until(t, () => document.querySelector('#flist .it.fold'));
    await playFromLibrary(t, 'Week 1', 'a');
    await playToEnd(t);
    await until(t, () => !document.getElementById('upnext').hidden);
    await t.fb.shortcut('play');
    await until(t, () => document.getElementById('title').textContent === 'b');
    assert.strictEqual(await uiOff(t), true, 'controls shown as the MKV opens');
    await until(t, () => !document.getElementById('v').paused && document.getElementById('v').readyState >= 3);
    assert.strictEqual(await uiOff(t), true);
    // the one message allowed: which sound plays, when the file's own can't (about the file, not the remote's command)
    const f = await t.page.evaluate(() => document.getElementById('flash').classList.contains('on') ? document.getElementById('flash').textContent : '');
    assert.ok(!f || /^(Sound|No sound): /.test(f), 'message shown: ' + f);
  } finally { await t.close(); c.done() }
});

test('with Reduce Motion the sidebar opens without sliding', async () => {
  const t = await openPage({ context: { reducedMotion: 'reduce' } });
  try {
    await t.page.click('#libBtn2');
    const d = await t.page.evaluate(() => getComputedStyle(document.getElementById('lib')).transitionDuration);
    assert.ok(d.split(',').every(x => parseFloat(x) === 0), 'sidebar transition: ' + d);
  } finally { await t.close() }
});

test('the remote’s play while the card asks and an MKV is still being prepared resumes it once ready', async () => {
  const t = await openPage();
  try {
    await t.page.evaluate(LIKE_SAFARI);
    const release = await slowRemux(t);
    await stoppedAt(t, MKV_NAME, 10, { d: '20' });
    await t.page.setInputFiles('#file', MKV);
    await until(t, () => !document.getElementById('resume').hidden);
    await t.fb.shortcut('play');
    await t.advance(2000);
    release();
    await until(t, () => !document.getElementById('v').paused && document.getElementById('v').readyState >= 2);
    assert.strictEqual(await asked(t), false);
    assert.ok(Math.abs((await video(t)).time - 7) < 1.5, 'not resumed 3 s before the spot: ' + (await video(t)).time);
  } finally { await t.close() }
});

test('Start over tapped while an MKV is still being prepared starts at the beginning', async () => {
  const t = await openPage();
  try {
    await t.page.evaluate(LIKE_SAFARI);
    await t.page.evaluate(() => { // the video's source opens only when released: the remux has begun, with the start it was given
      const MS = window.MediaSource; let rel; const gate = new Promise(r => { rel = r }); window.__release = () => rel();
      window.MediaSource = class extends MS { addEventListener(n, f, o) { return super.addEventListener(n, n === 'sourceopen' ? (...a) => gate.then(() => f(...a)) : f, o) } };
    });
    await stoppedAt(t, MKV_NAME, 10, { d: '20' });
    await t.page.setInputFiles('#file', MKV);
    await until(t, () => !document.getElementById('resume').hidden && !!document.getElementById('v').getAttribute('src'));
    await t.page.click('#rsOver');
    await t.page.evaluate(() => window.__release());
    await until(t, () => !document.getElementById('v').paused && document.getElementById('v').readyState >= 3);
    await t.page.waitForTimeout(300);
    assert.ok((await video(t)).time < 1.5, 'started at ' + (await video(t)).time);
  } finally { await t.close() }
});

test('an MKV whose spot turns out to be in its last 10 s, once its length is known, starts at the beginning', async () => {
  const t = await openPage();
  try {
    await t.page.evaluate(LIKE_SAFARI);
    await stoppedAt(t, MKV_NAME, 15, { d: '' });
    await t.page.setInputFiles('#file', MKV);
    await until(t, () => !document.getElementById('v').paused && document.getElementById('v').readyState >= 3);
    await t.page.waitForTimeout(300);
    assert.ok((await video(t)).time < 1.5, 'started at ' + (await video(t)).time);
    assert.strictEqual(await asked(t), false);
  } finally { await t.close() }
});

test('with "Resume automatically", opening a video and leaving it at once does not move its spot', async () => {
  const t = await openPage();
  try {
    await setting(t, 's_resumeMode', 'auto');
    await stoppedAt(t, 'clip.webm', 20);
    for (let i = 0; i < 2; i++) {
      await t.page.setInputFiles('#file', CLIP);
      await until(t, () => !document.getElementById('v').paused && document.getElementById('v').currentTime > 16);
      await t.page.waitForTimeout(600);
      await t.page.setInputFiles('#file', MKV);
      await t.page.waitForTimeout(400);
    }
    assert.strictEqual(await saved(t, 'clip.webm'), '20');
  } finally { await t.close() }
});

test('the Up next countdown waits while a panel is open', async () => {
  const c = folderOf([['a.webm', CLIP], ['b.webm', CLIP]]), t = await openPage();
  try {
    await setting(t, 's_atEnd', 'auto');
    await t.page.setInputFiles('#dir', c.root);
    await until(t, () => document.querySelector('#flist .it.fold'));
    await playFromLibrary(t, 'Week 1', 'a');
    await playToEnd(t);
    await until(t, () => !document.getElementById('upnext').hidden);
    await t.page.evaluate(() => document.getElementById('libBtn').click());
    await t.page.clock.runFor(6000);
    assert.strictEqual(await t.page.textContent('#title'), 'a', 'the next video started behind the sidebar');
    await t.page.evaluate(() => document.getElementById('libScrim').click());
    await t.page.clock.runFor(5200);
    await until(t, () => document.getElementById('title').textContent === 'b');
  } finally { await t.close(); c.done() }
});

test('if the device refuses to start a video, its play button shows at once', async () => {
  const t = await openPage();
  try {
    await t.page.evaluate(() => { HTMLMediaElement.prototype.play = function () {
      setTimeout(() => { window.__mid = getComputedStyle(document.getElementById('mid')).visibility; window.__ready = document.getElementById('v').classList.contains('ready') }, 0);
      return Promise.reject(new DOMException('Not allowed', 'NotAllowedError')) } });
    await t.page.setInputFiles('#file', CLIP);
    await until(t, () => window.__mid);
    assert.deepStrictEqual(await t.page.evaluate(() => ({ mid: window.__mid, ready: window.__ready })), { mid: 'visible', ready: false });
  } finally { await t.close() }
});

// ---------- small things left over from the first round ----------
test('Play next opens the video the card names, even after another folder is chosen', () => withCourse(async t => {
  await playFromLibrary(t, 'Week 1', 'a');
  await playToEnd(t);
  await until(t, () => !document.getElementById('upnext').hidden);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'other-'));
  try {
    fs.mkdirSync(path.join(dir, 'Other', 'Part 1'), { recursive: true });
    for (const n of ['x', 'y', 'z']) fs.copyFileSync(CLIP, path.join(dir, 'Other', 'Part 1', n + '.webm'));
    await t.page.setInputFiles('#dir', path.join(dir, 'Other'));
    await until(t, () => document.querySelector('#flist .it.fold[data-f="Part 1"]'));
    await t.page.evaluate(() => document.getElementById('libScrim').click());
    assert.strictEqual((await upNext(t)).name, 'b');
    await t.page.click('#unGo');
    await until(t, () => document.getElementById('title').textContent !== 'a' && !document.getElementById('v').paused);
    assert.strictEqual(await title(t), 'b');
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}));

test('a stop just under an hour or a day ago reads "an hour ago" and "yesterday"', async () => {
  const t = await openPage();
  try {
    for (const [days, says] of [[59.7 / 1440, 'an hour ago'], [23.7 / 24, 'yesterday'], [3 / 1440, '3 minutes ago']]) {
      await t.page.reload();
      await stoppedAt(t, 'clip.webm', 20, { daysAgo: days });
      await open(t);
      await until(t, () => !document.getElementById('resume').hidden);
      assert.strictEqual(await t.page.textContent('#rsTxt'), 'You stopped at 0:20 of 0:30 · ' + says);
    }
  } finally { await t.close() }
});

test('"Continue where you left off" gives a time only when the video will resume there', async () => {
  const t = await openPage();
  try {
    for (const [p, sub] of [[5, 'Week 1'], [20, 'Week 1 · at 0:20'], [-1, 'Week 1 · watched']]) {
      await t.page.evaluate(([p]) => { localStorage.setItem('last', 'Course/Week 1/a.webm'); localStorage.setItem('pos:Course/Week 1/a.webm', String(p)) }, [p]);
      await t.page.reload();
      assert.strictEqual(await t.page.textContent('#contSub'), sub);
    }
  } finally { await t.close() }
});

test('on a phone a long dotted name breaks between its parts, never inside a word', async () => {
  const { devices } = require('playwright');
  const { defaultBrowserType, ...phone } = devices['iPhone 8'];
  const t = await openPage({ context: phone });
  try {
    await t.page.evaluate(LIKE_SAFARI);
    const release = await slowRemux(t);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dotted-')), f = path.join(dir, 'Introduction.To.Molecular.Biology.Lecture.Twelve.Membranes.mkv');
    fs.copyFileSync(MKV, f);
    await t.page.setInputFiles('#file', f);
    fs.rmSync(dir, { recursive: true, force: true });
    await until(t, () => !document.getElementById('opening').hidden);
    const r = await t.page.evaluate(() => {
      const el = document.getElementById('opTxt'), w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), cs = [];
      for (let n; (n = w.nextNode());) for (let i = 0; i < n.length; i++) {
        const g = document.createRange(); g.setStart(n, i); g.setEnd(n, i + 1); cs.push({ c: n.data[i], top: Math.round(g.getBoundingClientRect().top) });
      }
      const at = []; for (let i = 1; i < cs.length; i++) if (cs[i].top > cs[i - 1].top + 2) at.push(cs[i - 1].c + '|' + cs[i].c);
      return { text: el.textContent, at };
    });
    assert.strictEqual(r.text, 'Preparing Introduction.To.Molecular.Biology.Lecture.Twelve.Membranes');
    assert.ok(r.at.length >= 1, 'the name fits on one line, so the test proves nothing');
    assert.deepStrictEqual(r.at.filter(b => !/^[ ._-]\|/.test(b)), [], 'broke inside a word: ' + JSON.stringify(r.at));
    release();
  } finally { await t.close() }
});
