// The design rules kept for all projects (Part 1 of the rulebook), checked on every page of the player.
// Styles: corners 8 · 13 · 21 (circles and capsules are shapes, not corners); spacing from 3 · 5 · 8 · 13 · 21 · 34;
// every colour a design token; motion at most 250 ms, transform and opacity only, none with Reduce Motion; full
// heights in dvh or svh, never vh alone.
// Behaviour: light and dark versions that follow the device unless Settings say otherwise (the video and its own
// controls stay dark); text contrast at least 4.5:1 in every theme; the status bar stays readable over a light page;
// selected things carry a mark and a border, not colour alone; one filled button on each card; focus moves into a
// card that asks something; Settings reopen where they were left.
// Run from the repository folder: node --test   (needs Node 22 and Playwright with Chromium)
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path'), fs = require('fs'), os = require('os');
const { openPage } = require('./harness');

const CLIP = path.join(__dirname, 'clip.webm');
const until = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 15000 });
const THEMES = ['blue', 'sky', 'teal', 'forest', 'graphite'];

// Rules the checks below set aside, each with the reason
const ALLOWED = {
  '#subs span': 'the subtitle box is sized in em, so it grows with the subtitle text',
  '#mid': 'the transport buttons spread with the screen, as in Apple’s own player',
  '#seek::-webkit-slider-thumb': 'the thumb is centred on the track by a negative margin',
};

// what every style sheet on a page breaks; runs in the page
function styleFindings(allowed) {
  const SPACE = [0, 3, 5, 8, 13, 21, 34], CORNER = [0, 8, 13, 21, 999], out = [];
  const px = v => [...v.matchAll(/(-?\d*\.?\d+)px/g)].map(m => Math.abs(+m[1]));
  const secs = v => v.split(',').map(s => s.trim()).map(s => s.endsWith('ms') ? parseFloat(s) / 1000 : parseFloat(s));
  const walk = rules => {
    for (const r of rules) {
      if (r instanceof CSSKeyframesRule) {
        for (const k of r.cssRules) for (const p of k.style) if (!/^(transform|opacity)$/.test(p)) out.push(`@keyframes ${r.name} animates ${p}`);
        continue;
      }
      if (!(r instanceof CSSStyleRule)) { if (r.cssRules) walk(r.cssRules); continue }
      const sel = r.selectorText, ok = Object.keys(allowed).some(a => sel.split(',').every(s => s.trim().startsWith(a)));
      for (const d of r.style.cssText.split(/;(?![^(]*\))/).map(s => s.trim()).filter(Boolean)) {
        const i = d.indexOf(':'), p = d.slice(0, i).trim(), v = d.slice(i + 1).replace(/!important/, '').trim();
        if (p.startsWith('--')) continue;
        if (/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|\b(white|black|red|green|blue|gray|grey|silver|navy)\b/i.test(v)) out.push(`${sel} { ${p}: ${v} } is a colour that is not a token`);
        if (/^(padding|margin|gap|row-gap|column-gap)(-|$)/.test(p) && !ok) {
          if (px(v).some(n => !SPACE.includes(n))) out.push(`${sel} { ${p}: ${v} } is off the spacing scale`);
          if (/\d(em|rem|%|vw|vh)\b/.test(v)) out.push(`${sel} { ${p}: ${v} } is spacing that is not from the scale`);
        }
        if (/radius$/.test(p) && !ok && !/^(50%( 50%)?|var\(--r[0-9r]\))$/.test(v)) {
          if (px(v).some(n => !CORNER.includes(n)) || /\d(em|rem|vw|vh)\b/.test(v)) out.push(`${sel} { ${p}: ${v} } is a corner off 8, 13 and 21`);
        }
        if (/(^|[^a-z])\d*\.?\d+vh\b/.test(v)) out.push(`${sel} { ${p}: ${v} } uses vh; full heights use dvh or svh`);
      }
      const tp = r.style.transitionProperty, td = r.style.transitionDuration;
      if (tp) for (const p of tp.split(',').map(s => s.trim())) if (!/^(transform|opacity|visibility|none)$/.test(p)) out.push(`${sel} transitions ${p}; only transform and opacity may move`);
      if (td && secs(td).some(s => s > 0.25)) out.push(`${sel} transitions for ${td}; at most 250 ms`);
      const ad = r.style.animationDuration;
      if (ad && !/infinite/.test(r.style.animationIterationCount) && secs(ad).some(s => s > 0.25)) out.push(`${sel} animates for ${ad}; at most 250 ms`);
    }
  };
  for (const s of document.styleSheets) walk(s.cssRules);
  // inline styles written in the page
  for (const el of document.querySelectorAll('[style]')) if (/#[0-9a-f]{3,8}\b|rgba?\(/i.test(el.getAttribute('style'))) out.push(`<${el.tagName.toLowerCase()} style="${el.getAttribute('style')}"> has a colour that is not a token`);
  return out;
}

for (const page of ['index.html', 'setup.html', 'firebase.html', 'opensubtitles.html']) {
  test(`${page}: corners, spacing, colours and motion follow the design rules`, async () => {
    const t = await openPage();
    try {
      await t.page.goto(t.url(page));
      const found = await t.page.evaluate(styleFindings, ALLOWED);
      assert.deepStrictEqual(found, []);
    } finally { await t.close() }
  });
}

test('with Reduce Motion nothing on the page moves', async () => {
  const t = await openPage({ context: { reducedMotion: 'reduce' } });
  try {
    const moving = await t.page.evaluate(() => [...document.querySelectorAll('*')].flatMap(el => [null, '::before', '::after'].map(ps => {
      const cs = getComputedStyle(el, ps), td = cs.transitionDuration.split(',').map(parseFloat), an = cs.animationName;
      return td.some(s => s > 0) || (an !== 'none' && cs.display !== 'none') ? (el.id ? '#' + el.id : el.className || el.tagName) + (ps || '') : null;
    })).filter(Boolean));
    assert.deepStrictEqual(moving, []);
  } finally { await t.close() }
});

// ---------- light and dark ----------
const lum = c => { const [r, g, b] = c.slice(0, 3).map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b };
const bgOf = (t, sel) => t.page.evaluate(sel => { const m = getComputedStyle(document.querySelector(sel)).backgroundColor.match(/[\d.]+/g).map(Number); return m }, sel);
async function courseOpen(t) { // a folder chosen and its list open in the sidebar, nothing playing
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-'));
  for (const [w, n] of [['Week 1', 'a'], ['Week 1', 'b'], ['Week 2', 'c']]) {
    fs.mkdirSync(path.join(dir, 'Course', w), { recursive: true });
    fs.copyFileSync(CLIP, path.join(dir, 'Course', w, n + '.webm'));
  }
  await t.page.setInputFiles('#dir', path.join(dir, 'Course'));
  await until(t, () => document.querySelector('#flist .it.fold'));
  await t.page.click('#flist .it.fold[data-f="Week 1"]');
  await until(t, () => document.querySelector('#vlist .it.vid'));
  return () => fs.rmSync(dir, { recursive: true, force: true });
}
const setting = (t, id, value) => t.page.evaluate(([id, value]) => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('change')) }, [id, value]);

test('the sidebar, Settings and the start screen follow the device’s light or dark look; the video’s controls stay dark', async () => {
  const t = await openPage({ context: { colorScheme: 'light' } });
  try {
    await t.page.setInputFiles('#file', CLIP);
    await until(t, () => document.getElementById('v').readyState >= 1);
    for (const [scheme, light] of [['light', true], ['dark', false]]) {
      await t.page.emulateMedia({ colorScheme: scheme });
      await t.page.evaluate(() => document.getElementById('setsheet').classList.add('on'));
      for (const sel of ['#setsheet .card', '#sheet .card', '#lib .pane', '#markPanel .mpc', '#empty'])
        assert.strictEqual(lum(await bgOf(t, sel)) > 0.6, light, `${sel} is not ${scheme}`);
      for (const sel of ['#resume', '#upnext', '#fitPanel', '#err', '#opening .frame'])
        assert.ok(lum(await bgOf(t, sel)) < 0.05, `${sel} is not dark with a ${scheme} device`);
      for (const sel of ['#libBtn', '#title', '#cur', '#err p', '#resume p', '#flash'])
        assert.ok(lum((await t.page.evaluate(sel => getComputedStyle(document.querySelector(sel)).color, sel)).match(/[\d.]+/g).map(Number)) > 0.6, `${sel} lost its light text over the video with a ${scheme} device`);
      await t.page.evaluate(() => document.getElementById('setsheet').classList.remove('on'));
    }
  } finally { await t.close() }
});

test('Settings can keep the look light or dark whatever the device shows, and the choice travels with the pairing', async () => {
  const t = await openPage({ context: { colorScheme: 'light' } });
  try {
    await t.page.click('#libBtn2');
    await t.page.click('#setBtn');
    assert.strictEqual(await t.page.inputValue('#s_appearance'), 'auto');
    assert.deepStrictEqual(await t.page.evaluate(() => [...document.querySelectorAll('#s_appearance option')].map(o => o.textContent)), ['Same as this device', 'Light', 'Dark']);
    await setting(t, 's_appearance', 'dark');
    assert.ok(lum(await bgOf(t, '#setsheet .card')) < 0.05, 'Dark did not make Settings dark on a light device');
    await t.page.emulateMedia({ colorScheme: 'dark' });
    await setting(t, 's_appearance', 'light');
    assert.ok(lum(await bgOf(t, '#setsheet .card')) > 0.6, 'Light did not make Settings light on a dark device');
    await t.page.click('#setDone');
    const code = await t.page.evaluate(() => { const s = localStorage.getItem('settings:studyplay-testchannel01'); return JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))))) });
    assert.strictEqual(code.appearance, 'light');
    await t.page.reload();
    assert.ok(lum(await bgOf(t, '#setsheet .card')) > 0.6, 'the choice was lost on reload');
  } finally { await t.close() }
});

test('every theme, light and dark, keeps text at a contrast of at least 4.5:1', async () => {
  const t = await openPage({ role: 'player' });
  const done = await courseOpen(t);
  try {
    await t.page.click('#setBtn'); // draws the theme tiles
    const found = [];
    for (const scheme of ['light', 'dark']) {
      await t.page.emulateMedia({ colorScheme: scheme });
      for (const th of THEMES) {
        await t.page.evaluate(th => { document.getElementById('setsheet').classList.add('on'); document.querySelector(`#themeOpts [data-theme="${th}"]`).click() }, th);
        for (const surface of ['#setsheet .card', '#sheet .card', '#subsheet .card', '#lib', '#empty', '#markPanel .mpc']) {
          found.push(...(await t.page.evaluate(([surface, label]) => {
            const parse = s => { const p = (s.match(/[\d.]+/g) || []).map(Number); return p.length >= 3 ? [p[0], p[1], p[2], p.length > 3 ? p[3] : 1] : null };
            const over = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
            const L = c => { const [r, g, b] = c.slice(0, 3).map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b };
            const ids = ['setsheet', 'sheet', 'subsheet', 'markPanel'];
            for (const id of ids) document.getElementById(id).classList.toggle('on', surface.startsWith('#' + id));
            document.getElementById('lib').classList.toggle('on', surface === '#lib');
            document.getElementById('adv').open = true;
            const root = document.querySelector(surface), out = [];
            for (const el of [root, ...root.querySelectorAll('*')]) {
              if (![...el.childNodes].some(n => n.nodeType === 3 && n.data.trim())) continue;
              if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest('svg')) continue;
              let bg = [0, 0, 0, 1]; const layers = [];
              for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break } }
              for (let i = layers.length - 1; i >= 0; i--) bg = over(layers[i], bg);
              const cs = getComputedStyle(el), fg = over(parse(cs.color), bg), a = L(fg), b = L(bg), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
              const large = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && +cs.fontWeight >= 700);
              if (ratio < (large ? 3 : 4.5)) out.push(`${label}: "${el.textContent.trim().slice(0, 30)}" in ${surface} is ${ratio.toFixed(2)}:1`);
            }
            for (const id of ids) document.getElementById(id).classList.remove('on');
            return out;
          }, [surface, scheme + ' ' + th])));
        }
      }
    }
    assert.deepStrictEqual(found, []);
  } finally { await t.close(); done() }
});

test('hints in empty fields keep 4.5:1, and the watched circles keep 3:1, in every theme light and dark', async () => {
  const t = await openPage({ role: 'player' });
  const done = await courseOpen(t);
  try {
    await t.page.click('#setBtn');
    const found = [];
    for (const scheme of ['light', 'dark']) {
      await t.page.emulateMedia({ colorScheme: scheme });
      for (const th of THEMES) {
        await t.page.evaluate(th => document.querySelector(`#themeOpts [data-theme="${th}"]`).click(), th);
        found.push(...(await t.page.evaluate(label => {
          const parse = s => { const p = (s.match(/[\d.]+/g) || []).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1] };
          const over = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
          const L = c => { const [r, g, b] = c.slice(0, 3).map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b };
          const bgUnder = el => { let bg = [0, 0, 0, 1]; const layers = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c[3] > 0) { layers.push(c); if (c[3] >= 1) break } } for (let i = layers.length - 1; i >= 0; i--) bg = over(layers[i], bg); return bg };
          const ratio = (fg, bg) => { const a = L(over(fg, bg)), b = L(bg); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
          const out = [];
          for (const id of ['osKey', 'fbUrl']) {
            const el = document.getElementById(id), r = ratio(parse(getComputedStyle(el, '::placeholder').color), bgUnder(el));
            if (r < 4.5) out.push(`${label}: the hint in #${id} is ${r.toFixed(2)}:1`);
          }
          for (const sel of ['#vlist .it.vid:not(.done) .mk1 span']) {
            const el = document.querySelector(sel), r = ratio(parse(getComputedStyle(el).borderTopColor), bgUnder(el));
            if (r < 3) out.push(`${label}: the watched circle in the video list is ${r.toFixed(2)}:1`);
          }
          return out;
        }, scheme + ' ' + th)));
      }
    }
    assert.deepStrictEqual(found, []);
  } finally { await t.close(); done() }
});

test('on a first visit the page has its colours before the script runs, the same ones the script then sets', async () => {
  const t = await openPage();
  try {
    const names = await t.page.evaluate(() => [...new Set(document.getElementById('tokens').textContent.match(/--[a-zA-Z0-9]+(?=:)/g))]);
    const read = names => [document.documentElement, document.getElementById('resume')].map(el => names.map(n => n + ':' + getComputedStyle(el).getPropertyValue(n).trim()));
    const set = {};
    for (const s of ['light', 'dark']) { await t.page.emulateMedia({ colorScheme: s }); set[s] = await t.page.evaluate(read, names) }
    await t.page.setContent(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace(/<script\b[\s\S]*?<\/script>/g, ''));
    for (const s of ['light', 'dark']) {
      await t.page.emulateMedia({ colorScheme: s });
      assert.deepStrictEqual(await t.page.evaluate(read, names), set[s], `the ${s} colours before the script runs`);
    }
  } finally { await t.close() }
});

test('over a light page the status bar keeps a dark band behind it, and cards stay clear of it', async () => {
  const t = await openPage({ context: { colorScheme: 'light', viewport: { width: 1180, height: 820 } } });
  try {
    await t.page.evaluate(() => document.documentElement.style.setProperty('--sat', '24px')); // as in a Home Screen app on iPad
    const band = sel => t.page.evaluate(sel => { const cs = getComputedStyle(document.querySelector(sel), '::before'); return { h: cs.height, bg: cs.backgroundColor.match(/[\d.]+/g).map(Number) } }, sel);
    for (const sel of ['#empty', '#pf']) {
      const b = await band(sel);
      assert.strictEqual(b.h, '24px', `${sel} has no band under the status bar`);
      assert.ok(lum(b.bg) < 0.1 && (b.bg[3] === undefined || b.bg[3] === 1), `${sel}’s band is not dark: ${b.bg}`);
    }
    await t.page.emulateMedia({ colorScheme: 'dark' });
    assert.ok(lum((await band('#pf')).bg) < 0.02, 'the band stands out in dark');
    await t.page.click('#libBtn2');
    await t.page.click('#setBtn');
    for (const sel of ['#setsheet .card']) assert.ok(await t.page.evaluate(sel => document.querySelector(sel).getBoundingClientRect().top >= 24, sel), `${sel} runs under the status bar`);
  } finally { await t.close() }
});

// ---------- marks, filled buttons, focus, where Settings reopen ----------
test('chosen tiles, the open folder, the speed in use and subtitles that are on carry a mark and a border, not colour alone', async () => {
  const t = await openPage();
  const done = await courseOpen(t);
  try {
    await t.page.click('#vlist .it.vid');
    await until(t, () => !document.getElementById('v').paused);
    await t.page.evaluate(() => document.getElementById('rate').click()); // the speed presets
    await t.page.dispatchEvent('#fitBtn', 'pointerdown'); // a long press opens the picture sizes
    await t.page.clock.runFor(600);
    await t.page.evaluate(() => { document.getElementById('subBtn').classList.add('on'); document.getElementById('setBtn').click(); document.getElementById('lib').classList.add('on') });
    const r = await t.page.evaluate(() => {
      const marked = el => { const a = getComputedStyle(el, '::after'), b = getComputedStyle(el, '::before'), m = x => x.content !== 'none' && x.display !== 'none'; return m(a) || m(b) };
      const bordered = el => { const cs = getComputedStyle(el); return parseFloat(cs.borderTopWidth) > 0 && cs.borderTopColor !== 'rgba(0, 0, 0, 0)' || /inset/.test(cs.boxShadow) };
      const out = {};
      for (const sel of ['#themeOpts .opt.on', '#fitOpts .opt.on', '#fitPanel button.on', '#presets button.on', '#subBtn.on', '#flist .it.fold.sel']) {
        const el = document.querySelector(sel); out[sel] = el ? { mark: marked(el), border: bordered(el) } : 'missing';
      }
      const cur = document.querySelector('#vlist .it.cur b'); out.playing = cur ? marked(cur) : 'missing';
      return out;
    });
    for (const [sel, v] of Object.entries(r)) if (sel !== 'playing') assert.deepStrictEqual(v, { mark: true, border: true }, sel);
    assert.strictEqual(r.playing, true, 'the video playing is shown by colour alone');
  } finally { await t.close(); done() }
});

test('each card has at most one filled button', async () => {
  const t = await openPage({ role: 'player' });
  try {
    const filled = await t.page.evaluate(() => {
      const out = {}, probe = document.createElement('i');
      document.body.append(probe);
      const colours = ['--acc', '--accH'].map(k => { probe.style.background = `var(${k})`; return getComputedStyle(probe).backgroundColor });
      for (const id of ['setsheet', 'sheet', 'subsheet']) {
        const s = document.getElementById(id); s.classList.add('on');
        out[id] = [...s.querySelectorAll('button')].filter(b => b.checkVisibility() && colours.includes(getComputedStyle(b).backgroundColor)).map(b => b.id || b.textContent.trim());
        s.classList.remove('on');
      }
      return out;
    });
    assert.deepStrictEqual(filled, { setsheet: ['setDone'], sheet: ['close'], subsheet: ['subDone'] });
  } finally { await t.close() }
});

test('focus moves into the resume and Up next cards, and the keyboard answers them', async () => {
  const t = await openPage();
  const done = await courseOpen(t);
  try {
    await t.page.evaluate(() => { localStorage.setItem('pos:Course/Week 1/b.webm', '20'); localStorage.setItem('dur:Course/Week 1/b.webm', '30.008') });
    await t.page.click('#vlist .it.vid'); // a
    await until(t, () => !document.getElementById('v').paused && isFinite(document.getElementById('v').duration));
    await t.page.evaluate(() => { const v = document.getElementById('v'); v.currentTime = v.duration - 0.6 });
    await until(t, () => !document.getElementById('upnext').hidden);
    assert.strictEqual(await t.page.evaluate(() => document.activeElement.id), 'unGo');
    await t.page.keyboard.press('Space');
    await until(t, () => !document.getElementById('resume').hidden);
    assert.strictEqual(await t.page.textContent('#title'), 'b');
    assert.strictEqual(await t.page.evaluate(() => document.activeElement.id), 'rsGo');
    await t.page.keyboard.press('Enter');
    await until(t, () => { const v = document.getElementById('v'); return !v.paused && v.currentTime > 17 });
    assert.strictEqual(await t.page.evaluate(() => document.getElementById('resume').hidden), true);
  } finally { await t.close(); done() }
});

test('a card that comes up while the person types in a sheet leaves the focus, and the typing, where they are', async () => {
  const t = await openPage();
  const done = await courseOpen(t);
  try {
    await t.page.click('#vlist .it.vid'); // a
    await until(t, () => !document.getElementById('v').paused && isFinite(document.getElementById('v').duration));
    await t.page.evaluate(() => document.getElementById('subBtn').click()); // the Subtitles sheet, the video playing on behind it
    await until(t, () => document.getElementById('subsheet').classList.contains('on'));
    await t.page.focus('#osKey');
    await t.page.keyboard.type('ab');
    await t.page.evaluate(() => { const v = document.getElementById('v'); v.currentTime = v.duration - 0.6 });
    await until(t, () => !document.getElementById('upnext').hidden);
    assert.strictEqual(await t.page.evaluate(() => document.activeElement.id), 'osKey', 'the Up next card took the focus from the field');
    await t.page.keyboard.type(' c');
    assert.strictEqual(await t.page.inputValue('#osKey'), 'ab c');
    assert.strictEqual(await t.page.textContent('#title'), 'a', 'the typing pressed Play next');
  } finally { await t.close(); done() }
});

test('the space bar presses a focused button in the Remote sheet, as in the other sheets, and leaves the video alone', async () => {
  const t = await openPage({ role: 'player' });
  try {
    await t.page.setInputFiles('#file', CLIP);
    await until(t, () => !document.getElementById('v').paused);
    await t.page.evaluate(() => document.getElementById('sheet').classList.add('on'));
    await t.page.focus('#close');
    await t.page.keyboard.press('Space');
    assert.strictEqual(await t.page.evaluate(() => document.getElementById('sheet').classList.contains('on')), false, 'Space did not press Done');
    assert.strictEqual(await t.page.evaluate(() => document.getElementById('v').paused), false, 'Space paused the video behind the sheet');
  } finally { await t.close() }
});

test('Settings reopen where they were left, Advanced included', async () => {
  const t = await openPage({ context: { viewport: { width: 1024, height: 600 } } });
  try {
    await t.page.click('#libBtn2');
    await t.page.click('#setBtn');
    await t.page.evaluate(() => { document.getElementById('adv').open = true; const c = document.querySelector('#setsheet .card'); c.scrollTop = 400; c.dispatchEvent(new Event('scroll')) });
    const top = await t.page.evaluate(() => document.querySelector('#setsheet .card').scrollTop);
    assert.ok(top > 300, 'the card does not scroll in this window');
    await t.page.click('#setDone');
    await t.page.click('#libBtn2');
    await t.page.click('#setBtn');
    assert.deepStrictEqual(await t.page.evaluate(() => ({ adv: document.getElementById('adv').open, top: document.querySelector('#setsheet .card').scrollTop })), { adv: true, top });
  } finally { await t.close() }
});

test('the page describes itself for links and Home Screen icons', async () => {
  const t = await openPage();
  try {
    const m = await t.page.evaluate(() => Object.fromEntries(['meta[name="description"]', 'meta[property="og:title"]', 'meta[property="og:description"]', 'meta[property="og:image"]', 'meta[name="theme-color"]'].map(s => [s, (document.querySelector(s) || {}).content || ''])));
    for (const [k, v] of Object.entries(m)) assert.ok(v.length > 0, `${k} is missing`);
    assert.match(m['meta[property="og:image"]'], /^https:\/\/eliasdally2\.github\.io\/study-player\/icon-512\.png$/);
  } finally { await t.close() }
});
