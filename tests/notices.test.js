// Licence and third-party notices stay in place: the MIT licence with its "as is" clause, the QR library's own MIT
// notice, Mediabunny's MPL notice in the built remux.js, and the player's short notice in Settings.
// Run from the repository folder: node --test
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('the licence and the third-party notices are present', () => {
  const lic = read('LICENSE');
  assert.match(lic, /^MIT License\n\nCopyright \(c\) 2026 eliasdally2\n/);
  assert.match(lic, /THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND/);
  assert.match(read('qrcode.min.js'), /^\/\*\n \* QR Code Generator for JavaScript[^]*Copyright \(c\) 2009 Kazuhiko Arase[^]*PROVIDED "AS IS"[^]*\*\/\nvar qrcode=/);
  const rx = read('remux.js');
  assert.match(rx, /^\/\* Study Player remux\.js[^]*Mediabunny 1\.66\.8[^]*MPL-2\.0/);
  assert.match(rx, /Mozilla Public\s+\*\s+License, v\. 2\.0/);
  const legal = /<p class="note" id="legal">([^]*?)<\/p>/.exec(read('index.html'));
  assert.ok(legal, 'Settings has no licence notice');
  assert.match(legal[1], /provided as is, without warranty.*MIT licence.*isn’t affiliated with OpenSubtitles, Firebase, Google or Apple/);
  assert.match(read('README.md'), /## Licence[^]*\[MIT licence\]\(LICENSE\)[^]*Mozilla Public License 2\.0[^]*Kazuhiko Arase/);
});
