# Study Player

A video player for iPad Safari that plays local files (single file or a whole folder) and can be controlled remotely, e.g. from an Apple Shortcut on an iPhone.

Open https://eliasdally2.github.io/study-player/ and tap **Remote**.

The remote's commands travel through your own free Firebase Realtime Database, with no daily message limit. [firebase.html](https://eliasdally2.github.io/study-player/firebase.html) shows how to create one (about 5 minutes in a browser) and gives the database rules. Then paste the database's address in **Remote** on the player and scan its QR code with the controller device for the Shortcut's steps.

## Formats

MP4, MOV, M4V and WebM play directly. MKV and MPEG-TS (.ts, .m2ts, .mts) files, which Safari can't open, are repackaged on the device as they play: the picture and sound are copied as they are, not re-encoded, so it is quick and the quality is unchanged. If a file's sound can't play on the device (DTS, for example), another of its sound tracks is used when there is one. A codec the device can't decode (such as Xvid in an AVI file) still can't play, and the player says so.

The repackaging uses [Mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0). `remux.js` is built from `tools/remux.src.mjs` with `tools/build-remux.sh`, and is only loaded when such a file is opened.

## Subtitles

Tap **Subtitles** while a video plays to:

- search [OpenSubtitles](https://www.opensubtitles.com) starting from the video's name, with your own free API key ([opensubtitles.html](https://eliasdally2.github.io/study-player/opensubtitles.html) shows how to get one; the key stays on the device);
- choose an .srt or .vtt file from Files;
- move the timing earlier or later, change the text size, or turn them off.

A subtitle file with the video's name next to it in the folder is used by itself. Downloaded or chosen subtitles are kept on the device for that video.

Tests: `node --test` (Node 22 and Playwright with Chromium; Firebase and OpenSubtitles are faked locally).
