# Study Player

A video player for iPad Safari that plays local files (single file or a whole folder) and can be controlled remotely, e.g. from an Apple Shortcut on an iPhone.

Open https://eliasdally2.github.io/study-player/ and tap **Remote**.

The remote's commands travel through your own free Firebase Realtime Database, with no daily message limit. [firebase.html](https://eliasdally2.github.io/study-player/firebase.html) shows how to create one (about 5 minutes in a browser) and gives the database rules. Then paste the database's address in **Remote** on the player and scan its QR code with the controller device for the Shortcut's steps.

Tests: `node --test` (Node 22 and Playwright with Chromium; Firebase is faked locally).
