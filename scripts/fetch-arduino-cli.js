'use strict';

// Downloads the arduino-cli binaries that get bundled inside the packaged app,
// so people who install the app don't need to install arduino-cli themselves.
//
//   node scripts/fetch-arduino-cli.js
//
// Puts them in vendor/arduino-cli/<platform>-<arch>/ (gitignored). Each
// download is checked against the SHA-256 published by Arduino.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const VERSION = '1.6.0';

// SHA-256 values from https://github.com/arduino/arduino-cli/releases/download/v1.6.0/1.6.0-checksums.txt
const TARGETS = [
  {
    dir: 'darwin-arm64',
    file: `arduino-cli_${VERSION}_macOS_ARM64.tar.gz`,
    sha256: 'dc70f037fcbc8e7add892282bed5bab5eac317ff00bf0dd2f21e4a8e1d338a1c',
    exe: 'arduino-cli',
  },
  {
    dir: 'darwin-x64',
    file: `arduino-cli_${VERSION}_macOS_64bit.tar.gz`,
    sha256: 'af6a30cf5f57cc076b45fe55c6fd389440156f70706e7f8d3302a11a9fe32913',
    exe: 'arduino-cli',
  },
  {
    dir: 'win32-x64',
    file: `arduino-cli_${VERSION}_Windows_64bit.zip`,
    sha256: '2769b9b282ce597db9679d8ec14d726d57004ca4205ef4d7a795bf36b6cdc9d8',
    exe: 'arduino-cli.exe',
  },
];

const VENDOR = path.join(__dirname, '..', 'vendor', 'arduino-cli');

async function fetchTarget(t) {
  const outDir = path.join(VENDOR, t.dir);
  const outExe = path.join(outDir, t.exe);
  const stamp = path.join(outDir, '.version');

  if (fs.existsSync(outExe) && fs.existsSync(stamp) &&
      fs.readFileSync(stamp, 'utf8').trim() === VERSION) {
    console.log(`✔ ${t.dir}: arduino-cli ${VERSION} already present`);
    return;
  }

  const url = `https://github.com/arduino/arduino-cli/releases/download/v${VERSION}/${t.file}`;
  console.log(`↓ ${t.dir}: downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());

  const actual = crypto.createHash('sha256').update(buf).digest('hex');
  if (actual !== t.sha256) {
    throw new Error(`Checksum mismatch for ${t.file}\n  expected ${t.sha256}\n  got      ${actual}`);
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arduino-cli-'));
  try {
    const archive = path.join(tmp, t.file);
    fs.writeFileSync(archive, buf);
    // bsdtar (built into macOS and Windows 10+) handles both .tar.gz and .zip
    execFileSync('tar', ['-xf', archive, '-C', tmp]);

    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });
    fs.copyFileSync(path.join(tmp, t.exe), outExe);
    fs.chmodSync(outExe, 0o755);
    fs.writeFileSync(stamp, VERSION + '\n');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`✔ ${t.dir}: arduino-cli ${VERSION} ready`);
}

(async () => {
  for (const t of TARGETS) await fetchTarget(t);
})().catch((err) => {
  console.error('✖ ' + err.message);
  process.exit(1);
});
