# Study Player

A video player for iPad Safari that plays local files (single file or a whole folder) and can be paused/played remotely, e.g. from an Apple Shortcut.

Open https://eliasdally2.github.io/study-player/ and tap **Remote** for the Shortcut URL.

Commands travel through an ntfy.sh channel (free, 250 messages a day per network) or, once set up, through your own free Firebase Realtime Database, with no daily limit: see [firebase.html](https://eliasdally2.github.io/study-player/firebase.html). The player listens on both.

Tests: `node --test` (Node 22 and Playwright with Chromium; ntfy and Firebase are faked locally).
