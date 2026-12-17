# Study Player

A video player for iPad Safari that plays local files (single file or a whole folder) and can be controlled remotely, e.g. from an Apple Shortcut on an iPhone.

Open https://eliasdally2.github.io/study-player/ and tap **Remote**.

The remote's commands travel through your own free Firebase Realtime Database, with no daily message limit. [firebase.html](https://eliasdally2.github.io/study-player/firebase.html) shows how to create one (about 5 minutes in a browser) and gives the database rules. Then paste the database's address in **Remote** on the player and scan its QR code with the controller device for the Shortcut's steps.

## Formats

MP4, MOV, M4V and WebM play directly. MKV and MPEG-TS (.ts, .m2ts, .mts) files, which Safari can't open, are repackaged on the device as they play: the picture and sound are copied as they are, not re-encoded, so it is quick and the quality is unchanged. If a file's sound can't play on the device (DTS, for example), another of its sound tracks is used when there is one. A codec the device can't decode (such as Xvid in an AVI file) still can't play, and the player says so.

The repackaging uses [Mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0). `remux.js` is built from `tools/remux.src.mjs` with `tools/build-remux.sh`, and is only loaded when such a file is opened.

## Picking up and moving on

Open a video you stopped partway and the player asks: **Resume** (3 seconds before where you stopped, so you catch the sentence) or **Start over**, with when you last watched it. A stop in the first 10 seconds starts from the beginning; a stop in the last 10 seconds counts as watched. Settings → **Watching** → *When I open a video I stopped partway* can instead resume or start over without asking. The remote's play answers the question without showing anything on the screen.

When a video in a folder ends, the next one in the same folder is offered (**Play next** or **Close**); the remote's play opens it. *When a video ends* in the same place can stop instead, or play the next video by itself after 5 seconds.

While a video opens, its name shows where the picture will be; when playback waits for the file, a spinner appears after a moment.

## Look

The sidebar, Settings and the start screen are light or dark as the device is; Settings → **Picture and look** → *Appearance* can keep them light or dark instead, and the colour theme (five, each with a light and a dark version) is chosen there too. The video and its own controls always stay dark. The pages follow one set of design rules: spacing from 3 · 5 · 8 · 13 · 21 · 34 px, corners of 8, 13 and 21 px, every colour a named token, text contrast of at least 4.5:1, motion no longer than 250 ms and none when the device asks for less motion, chosen things marked with a tick or a border rather than colour alone. `tests/design.test.js` checks them.

## Subtitles

Tap **Subtitles** while a video plays to:

- search [OpenSubtitles](https://www.opensubtitles.com) starting from the video's name, with your own free API key ([opensubtitles.html](https://eliasdally2.github.io/study-player/opensubtitles.html) shows how to get one; the key stays on the device);
- choose an .srt or .vtt file from Files;
- move the timing earlier or later, change the text size, or turn them off.

A subtitle file with the video's name next to it in the folder is used by itself. Downloaded or chosen subtitles are kept on the device for that video.

## Licence

Study Player is released under the [MIT licence](LICENSE): it is provided as is, without warranty, and its authors aren't liable for how it is used.

It plays files that are already on your device; it doesn't host, share or download videos. You are responsible for the videos and subtitles you play, and for following OpenSubtitles' and Firebase's terms with your own key and database. Study Player isn't affiliated with or endorsed by OpenSubtitles, Firebase, Google or Apple.

Included third-party code keeps its own licence:

- `remux.js` includes [Mediabunny](https://github.com/Vanilagy/mediabunny), © Vanilagy and contributors, under the [Mozilla Public License 2.0](https://mozilla.org/MPL/2.0/). Its source is the npm package `mediabunny@1.66.8`.
- `qrcode.min.js` is [QR Code Generator](https://github.com/kazuhikoarase/qrcode-generator), © 2009 Kazuhiko Arase, under the MIT licence (notice at the top of the file). "QR Code" is a registered trademark of DENSO WAVE INCORPORATED.

Tests: `node --test` (Node 22 and Playwright with Chromium; Firebase and OpenSubtitles are faked locally).

Device simulations, on demand: `tests/devices.sim.js` runs the main flows (first setup, the QR code read from a screenshot and opened on a phone, the phone's test, a folder, the remote, Up next, the resume card, Settings, an MKV opening) at iPad, iPhone and Mac sizes in Chromium, saves screenshots, and fails on controls that are cut off, covered, overlapping or under 44 px, or text under 11 px. It needs `npm i jsqr pngjs` (see the top of the file); `SCHEME=dark` runs it with the devices set to dark. It emulates screen size, touch and pixel density, not Safari itself.
