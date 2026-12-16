// More formats and subtitles. MKV plays by being repackaged on the device (picture and sound copied as they are), with a
// sound track the device can play; a format that can't play says so. Subtitles come from OpenSubtitles (with the
// person's own API key, which stays on the device), from a file, or from a subtitle file next to the video, and are
// kept for that video. OpenSubtitles is faked by the harness.
// Run from the repository folder: node --test   (needs Node 22 and Playwright with Chromium)
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { openPage, OS_KEY } = require('./harness');

const MKV_NAME = 'Some.Show.S01E02.1080p.WEB-DL.x264.mkv', MKV = path.join(__dirname, MKV_NAME);
const $text = (t, id) => t.page.evaluate(i => document.getElementById(i).textContent, id);
const $hidden = (t, id) => t.page.evaluate(i => document.getElementById(i).hidden, id);
const subsShown = t => $text(t, 'subs');

// OpenSubtitles' hash: the file's size plus its first and last 64 KB read as 64-bit little-endian numbers
function movieHash(file) {
  const b = fs.readFileSync(file), n = 65536; let h = BigInt(b.length);
  for (const o of [0, b.length - n]) for (let i = 0; i < n; i += 8) h = (h + b.readBigUInt64LE(o + i)) & 0xFFFFFFFFFFFFFFFFn;
  return h.toString(16).padStart(16, '0');
}

// Chromium can open MKV files itself; Safari can't. Make the page see what Safari reports, so MKV takes Safari's path.
const likeSafari = t => t.page.evaluate(() => {
  const cpt = HTMLMediaElement.prototype.canPlayType;
  HTMLMediaElement.prototype.canPlayType = function (type) { return /matroska|mp2t/.test(type) ? '' : cpt.call(this, type) };
});
async function openVideo(t, file) { // pick a video in Files, the way a person does
  await likeSafari(t);
  await t.page.setInputFiles('#file', file);
  await t.page.waitForFunction(() => { const v = document.getElementById('v'); return v.readyState >= 2 && !v.paused }, null, { timeout: 20000 });
}
const until = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 15000 });

async function saveKey(t) { // Subtitles → paste the API key → Save
  await t.page.click('#subBtn');
  await t.page.fill('#osKey', OS_KEY);
  await t.page.click('#osKeyUse');
  await until(t, () => /Key saved/.test(document.getElementById('osMsg').textContent));
}
async function search(t) {
  await t.page.click('#osGo');
  await until(t, () => document.querySelectorAll('#osRes button').length > 0 || /No subtitles|Could not|didn’t/.test(document.getElementById('osMsg').textContent));
}

test('an MKV video plays, repackaged on the device, with a sound track the device can play, and seeks both ways', async () => {
  const t = await openPage();
  try {
    await openVideo(t, MKV);
    const st = await t.page.evaluate(() => { const v = document.getElementById('v'); return { dur: v.duration, src: v.src.slice(0, 5), err: document.getElementById('err').hidden, flash: document.getElementById('flash').textContent, title: document.getElementById('title').textContent } });
    assert.ok(Math.abs(st.dur - 20) < 0.5, 'duration ' + st.dur);
    assert.strictEqual(st.src, 'blob:');
    assert.strictEqual(st.err, true, 'an error was shown');
    assert.strictEqual(st.title, 'Some.Show.S01E02.1080p.WEB-DL.x264');
    // the file's default sound is Dolby Digital, which this browser can't play: the French Opus track plays instead
    assert.strictEqual(st.flash, 'Sound: French. Dolby Digital (AC-3) (English) can’t play on this device');
    await t.page.evaluate(() => { document.getElementById('v').currentTime = 14 });
    await until(t, () => { const v = document.getElementById('v'); return v.currentTime > 14.3 && !v.paused });
    await t.page.evaluate(() => { document.getElementById('v').currentTime = 3 });
    await until(t, () => { const v = document.getElementById('v'); return v.currentTime > 3.3 && v.currentTime < 10 && !v.paused });
    assert.strictEqual(await $hidden(t, 'err'), true);
  } finally { await t.close() }
});

test('an MKV video resumes where it was stopped', async () => {
  const t = await openPage();
  try {
    await t.page.evaluate(n => localStorage.setItem('pos:' + n, '12'), MKV_NAME);
    await openVideo(t, MKV);
    await until(t, () => document.getElementById('v').currentTime >= 12);
    assert.strictEqual(await $text(t, 'flash'), 'Resumed at 0:12');
  } finally { await t.close() }
});

test('a video in a format the device can’t play says so plainly', async () => {
  const t = await openPage();
  try {
    await t.page.setInputFiles('#file', path.join(__dirname, 'lecture.avi'));
    await until(t, () => !document.getElementById('err').hidden);
    assert.strictEqual(await $text(t, 'errTxt'), 'This video’s format (AVI) can’t play on this device.');
  } finally { await t.close() }
});

test('subtitles from OpenSubtitles: the key is checked, the search starts from the video’s name, and the subtitle is shown and kept', async () => {
  const t = await openPage();
  try {
    t.os.hash = movieHash(MKV);
    await openVideo(t, MKV);
    await t.page.click('#subBtn');
    assert.strictEqual(await $hidden(t, 'osNoKey'), false, 'the key field is not shown');
    assert.strictEqual(await $hidden(t, 'osForm'), true, 'the search is shown without a key');
    assert.strictEqual(await $text(t, 'subNow'), 'No subtitles for this video yet.');
    assert.strictEqual(await t.page.getAttribute('#osNoKey a', 'href'), 'opensubtitles.html');
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'opensubtitles.html')), 'the guide is missing');
    await t.page.fill('#osKey', 'WrongKey0123456789abcdef');
    await t.page.click('#osKeyUse');
    await until(t, () => /didn’t accept/.test(document.getElementById('osMsg').textContent));
    assert.strictEqual(await t.page.evaluate(() => localStorage.getItem('osKey')), null, 'a refused key was saved');
    await t.page.fill('#osKey', OS_KEY);
    await t.page.click('#osKeyUse');
    await until(t, () => /Key saved/.test(document.getElementById('osMsg').textContent));
    assert.strictEqual(await t.page.inputValue('#osQ'), 'Some Show S01E02');
    await search(t);
    // GET parameters in alphabetical order, lowercase, season and episode taken out of the query, and the file's hash
    assert.strictEqual(t.os.searches.length, 1);
    assert.strictEqual(t.os.searches[0].search, '?episode_number=2&languages=en&moviehash=' + t.os.hash + '&query=some+show&season_number=1');
    const rows = await t.page.$$eval('#osRes button', bs => bs.map(b => b.textContent));
    assert.deepStrictEqual(rows.map(r => r.split('Matches')[0].split('Some Show -')[0]), ['Some.Show.S01E02.1080p.WEB-DL.x264', 'Some.Show.S01E02.720p.HDTV.x264', 'Some.Show.S01E02.SDH']);
    assert.match(rows[0], /Matches this video file · Some Show - S01E02 - Pilot · English · 1,200 downloads/);
    assert.match(rows[2], /For the hard of hearing/);
    await t.page.click('#osRes button[data-i="0"]');
    await until(t, () => document.getElementById('subs').textContent.includes('Subtitle 101'));
    assert.strictEqual(await t.page.$eval('#subs', e => e.innerHTML), '<span>Subtitle 101 <i>from</i> OpenSubtitles</span>', 'tags other than italics were not dropped');
    assert.strictEqual(await t.page.evaluate(() => document.getElementById('subsheet').classList.contains('on')), false, 'the panel stayed open');
    assert.strictEqual(await $text(t, 'flash'), 'Subtitles on: English');
    assert.strictEqual(await t.page.evaluate(() => document.getElementById('subBtn').classList.contains('on')), true);
    assert.deepStrictEqual(t.os.downloads, [{ file_id: 101, sub_format: 'srt' }]);
    assert.deepStrictEqual(t.os.fetched.map(f => f.apiKey), [''], 'the API key went to the download host');
    assert.strictEqual(await t.page.evaluate(k => location.href.includes(k) || document.getElementById('code').value.includes(k), OS_KEY), false, 'the API key is in the page address or pairing code');
    // the panel says how many downloads are left today, and can shift the timing and turn them off
    await t.page.click('#subBtn');
    assert.match(await $text(t, 'osKeyNote'), /^4 downloads left until .+\. Your OpenSubtitles API key is saved on this device only\. Change it$/);
    assert.strictEqual(await $text(t, 'subNow'), 'Showing: Some.Show.S01E02.1080p.WEB-DL.x264 (English)');
    await t.page.click('#subLate'); await t.page.click('#subLate');
    assert.strictEqual(await $text(t, 'subShiftTxt'), 'Shown 1.0 s later');
    await t.page.click('#subTog');
    assert.strictEqual(await subsShown(t), '');
    assert.strictEqual(await $text(t, 'subNow'), 'Turned off: Some.Show.S01E02.1080p.WEB-DL.x264 (English)');
    await t.page.click('#subTog');
    await t.page.click('#subDone');
    // opening the same video again brings its subtitle back without another download, with the same timing
    await openVideo(t, MKV);
    await until(t, () => document.getElementById('subs').textContent.includes('Subtitle 101'));
    assert.strictEqual(t.os.downloads.length, 1);
    await t.page.click('#subBtn');
    assert.strictEqual(await $text(t, 'subShiftTxt'), 'Shown 1.0 s later');
  } finally { await t.close() }
});

test('when OpenSubtitles won’t hand the file to the page, the player links to it, and a subtitle file from Files works', async () => {
  const t = await openPage();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subs-')), srt = path.join(dir, 'mine.srt');
  fs.writeFileSync(srt, Buffer.from('1\n00:00:00,000 --> 00:00:20,000\nMy own subtitle\n\n2\n00:00:20,000 --> 00:00:30,000\nLater\n', 'utf8'));
  try {
    t.os.linkCors = false;
    await openVideo(t, MKV);
    await saveKey(t);
    await search(t);
    await t.page.click('#osRes button:has-text("720p")');
    await until(t, () => /fetch the file itself/.test(document.getElementById('osMsg').textContent));
    assert.match(await t.page.$eval('#osMsg a', a => a.href), /^https:\/\/www\.opensubtitles\.com\/download\/tok1\/subfile\/102\.srt$/);
    assert.strictEqual(await subsShown(t), '');
    await t.page.setInputFiles('#subFile', srt);
    await until(t, () => document.getElementById('subs').textContent === 'My own subtitle');
    assert.strictEqual(await t.page.evaluate(() => document.getElementById('subsheet').classList.contains('on')), false);
  } finally { await t.close(); fs.rmSync(dir, { recursive: true, force: true }) }
});

test('when no downloads are left today, OpenSubtitles’ own message is shown', async () => {
  const t = await openPage();
  try {
    t.os.left = 1;
    await openVideo(t, MKV);
    await saveKey(t);
    await search(t);
    await t.page.click('#osRes button:has-text("720p")');
    await until(t, () => document.getElementById('subs').textContent.includes('Subtitle 102'));
    await t.page.click('#subBtn');
    assert.match(await $text(t, 'osKeyNote'), /^0 downloads left until /);
    await t.page.click('#osRes button:has-text("1080p")');
    await until(t, () => /allowed 5 subtitles/.test(document.getElementById('osMsg').textContent));
    assert.match(await $text(t, 'osMsg'), /^You have downloaded your allowed 5 subtitles for 24h\.Your quota will be renewed in 20 hours/);
    assert.ok((await subsShown(t)).includes('Subtitle 102'), 'the subtitle in use went away');
  } finally { await t.close() }
});

test('in a folder, a subtitle file with the video’s name is used by itself, and MKV durations are listed', async () => {
  const t = await openPage();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-')), week = path.join(dir, 'Course', 'Week 1');
  fs.mkdirSync(week, { recursive: true });
  fs.copyFileSync(MKV, path.join(week, MKV_NAME));
  fs.writeFileSync(path.join(week, MKV_NAME.replace(/\.mkv$/, '.en.srt')), '\uFEFF1\r\n00:00:00,000 --> 00:00:20,000\r\nFrom the folder\r\n');
  try {
    await likeSafari(t);
    await t.page.setInputFiles('#dir', path.join(dir, 'Course'));
    await until(t, () => document.querySelector('#flist .it.fold'));
    await t.page.click('#flist .it.fold');
    await until(t, () => /0:20/.test((document.querySelector('#vlist .it.vid i') || {}).textContent || ''));
    await t.page.click('#vlist .it.vid');
    await t.page.waitForFunction(() => { const v = document.getElementById('v'); return v.readyState >= 2 && !v.paused }, null, { timeout: 20000 });
    await until(t, () => document.getElementById('subs').textContent === 'From the folder');
  } finally { await t.close(); fs.rmSync(dir, { recursive: true, force: true }) }
});
