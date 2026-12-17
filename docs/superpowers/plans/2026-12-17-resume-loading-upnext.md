# Resume prompt, loading states and Up next Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ask Resume / Start over for videos stopped partway (with a setting), remember spots smartly, show what is
opening or buffering, and offer the next video in a folder when one ends.

**Architecture:** Everything lives in the single page `index.html` (one block-scoped script, settings in `DEF`
mirrored by `#s_<key>` fields). New overlays sit in `#app` beside `#err`. Playwright tests drive the page through
`tests/harness.js`; a separate simulation script runs the main flows at iPad, iPhone and Mac sizes.

**Tech Stack:** Plain HTML/CSS/JS, Playwright (Chromium) with `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-17-resume-loading-upnext-design.md`

## Global Constraints

- Remote commands show nothing on screen (no controls, bar or message); hiding a card is allowed.
- Targets ≥ 44 px; text ≥ 11 px; contrast ≥ 4.5:1; one filled button per card; button words on one line.
- Spacing 3 · 5 · 8 · 13 · 21 · 34; corners 8 small control · 13 card · 21 sheet; tabular numbers for times.
- Motion: enter ≤ 250 ms ease-out, leave shorter, transform/opacity only, none with Reduce Motion.
- No long dashes (—) in interface text; a wait says what is being read.
- Rewind on resume 3 s; ignore stops under 10 s; a stop in the last 10 s counts as watched (pos −1).

## Review Focus

1. Opening a video and leaving it while the card shows must not move its saved spot (no 3 s drift per visit).
2. A saved spot on a video whose duration was never stored: the card shows, and is re-checked when the duration is known.
3. The remote's play while the card shows: resumes, card gone, controls stay hidden.
4. The last video of a folder, or a single picked file, ends: no Up next.
5. Another video opened while the Up next countdown runs: the countdown stops and nothing else loads.

---

### Task 1: Resume setting, smart memory and the resume card

**Files:** Modify `index.html`; Test `tests/resume-upnext.test.js` (new); update `tests/formats-subtitles.test.js`
(tests that relied on silent resuming).

**Interfaces:**
- Produces: `S.resumeMode` ∈ `'ask' | 'auto' | 'start'` (default `'ask'`, field `#s_resumeMode`); old `resume:false`
  migrates to `'start'`. `resumeSpot(key) -> {p, d, at} | null` (qualifies when p ≥ 10 and, if d known, p ≤ d − 10).
  `load(f, key, opt)` with `opt.resume === true` from Continue. localStorage `seen:<key>` = ms of the last save.
  DOM: `#resume` card, `#rsTxt`, `#rsBar`, `#rsGo` (Resume, filled), `#rsOver` (Start over).

- [ ] Tests: ask shows "You stopped at 0:20 of 0:30" with Resume and Start over; Resume plays from 17; Start over
  from 0; leaving while asked keeps pos 20; auto resumes at 17 with "Resumed at 0:20"; start plays from 0; old
  `resume:false` shows "Start from the beginning"; pos 8 and pos 25 (of 30) start at 0 without a card; Continue
  resumes without a card; remote `play` while asked resumes with `#app.off` kept; playing past 20 s of 30 stores −1.
- [ ] Run them: they fail (no `#resume`).
- [ ] Implement in `index.html`; savers skip while asked; native and MKV paths share `resumeSpot`.
- [ ] Run the file and the whole suite: pass. Commit.

### Task 2: Opening placeholder and buffering spinner

**Files:** Modify `index.html`; Test `tests/resume-upnext.test.js`.

**Interfaces:** DOM `#opening` (`#opTxt`: "Opening <name>", "Preparing <name>" for MKV/TS), `#buffer`
(spinner; with Reduce Motion a still label "Reading the video"). Video gets class `ready` at its first picture.

- [ ] Tests: right after choosing a file `#opening` is shown with "Opening clip"; after `loadeddata` it is hidden and
  the video has `ready`; MKV says "Preparing Some.Show…"; a `waiting` event shows `#buffer` only after 600 ms and
  `playing` hides it; an error hides `#opening`.
- [ ] Run: fail. Implement. Run file and suite: pass. Commit.

### Task 3: Up next

**Files:** Modify `index.html`; Test `tests/resume-upnext.test.js`.

**Interfaces:** `S.atEnd` ∈ `'stop' | 'show' | 'auto'` (default `'show'`, field `#s_atEnd`). `nextOf(key) -> index | -1`
(next video in library order). DOM `#upnext`, `#unName`, `#unGo` (Play next, filled), `#unStay` (Close), `#unTxt`
("Up next" / "Up next in 5 s").

- [ ] Tests: in a folder of a.webm, b.webm, the end of a shows "Up next" with b; Play next opens b; with auto it opens b
  after 5 s; Close cancels; stop shows nothing; the last video shows nothing; the remote's play while shown opens b;
  opening another video cancels the countdown.
- [ ] Run: fail. Implement. Run file and suite: pass. Commit.

### Task 4: Device simulations and release

**Files:** Create `tests/devices.sim.js` (not part of `node --test`; run on demand), README, `version.json`, VERSION.

- [ ] A script runs, for iPad Pro 11 landscape, iPad portrait, iPad mini, iPhone 15, iPhone SE and a Mac window:
  start screen; Remote setup with a (fake) database; the QR code decoded from the screenshot (jsQR) and opened on the
  iPhone; the controller's test answered; a folder chosen; the resume card; settings; subtitles panel; Up next. It
  saves screenshots and fails on page errors, overlapping or off-screen controls, and targets under 44 px.
- [ ] Look at every screenshot; fix what is off; rerun.
- [ ] README: the new settings. Version bump, full suite, deploy, check version.json live.
