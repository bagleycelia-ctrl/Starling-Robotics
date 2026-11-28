'use strict';

const { execFile, execFileSync, spawn } = require('child_process');
const fs   = require('fs');
const path = require('path');
const os   = require('os');
const util = require('util');

const execFileAsync = util.promisify(execFile);

// ── Arduino CLI location ──────────────────────────────────────────────────────

const EXE = process.platform === 'win32' ? 'arduino-cli.exe' : 'arduino-cli';

// Copy bundled inside the packaged app (see scripts/fetch-arduino-cli.js),
// or the vendor/ copy when running from source with `npm start`.
const BUNDLED_PATHS = [
  process.resourcesPath && path.join(process.resourcesPath, 'arduino-cli', EXE),
  path.join(__dirname, '..', '..', 'vendor', 'arduino-cli', process.platform + '-' + process.arch, EXE),
].filter((p) => p && fs.existsSync(p));

// Checks these locations in order; falls back to PATH.
const CANDIDATE_PATHS = [
  ...BUNDLED_PATHS,
  '/usr/local/bin/arduino-cli',
  '/opt/homebrew/bin/arduino-cli',          // Apple Silicon Homebrew
  '/home/linuxbrew/.linuxbrew/bin/arduino-cli',
  path.join(os.homedir(), '.local/bin/arduino-cli'),
  'arduino-cli',                            // already in PATH
];

let _cliPath = null;

async function findCLI() {
  if (_cliPath) return _cliPath;

  for (const candidate of CANDIDATE_PATHS) {
    try {
      await execFileAsync(candidate, ['version'], { timeout: 5000 });
      _cliPath = candidate;
      return _cliPath;
    } catch (_) {
      // not found here; try next
    }
  }

  throw new Error(
    'arduino-cli not found.\n\n' +
    'Install it with one of these commands:\n' +
    '  macOS:  brew install arduino-cli\n' +
    '  Linux:  curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | sh\n' +
    '  Windows: winget install ArduinoSA.CLI\n\n' +
    'After installing, restart the app.'
  );
}

// ── Native port fallback (no arduino-cli needed) ──────────────────────────────

// Matches the common USB-serial chip names that Arduino boards use on macOS/Linux.
const SERIAL_RE = /^(cu\.usb|cu\.SLAB|cu\.wch|cu\.ch340|ttyUSB|ttyACM)/i;

function listWindowsPorts() {
  try {
    const output = execFileSync(
      'reg',
      ['query', 'HKLM\\HARDWARE\\DEVICEMAP\\SERIALCOMM'],
      { encoding: 'utf8', timeout: 5000 }
    );
    const ports = [];
    output.split(/\r?\n/).forEach((line) => {
      const m = line.trim().match(/(COM\d+)\s*$/i);
      // Built-in motherboard UARTs show up as \Device\SerialN; USB adapters use other names
      if (m) ports.push({ address: m[1], label: '', usb: !/^\\Device\\Serial\d+/i.test(line.trim()) });
    });
    return ports;
  } catch (_) {
    // Registry key doesn't exist when no serial devices have ever connected
    return [];
  }
}

function listNativePorts() {
  if (process.platform === 'win32') return listWindowsPorts();

  const devDir = '/dev/';
  try {
    return fs.readdirSync(devDir)
      .filter((name) => SERIAL_RE.test(name))
      .map((name) => ({ address: devDir + name, label: '', usb: true }));
  } catch (_) {
    return [];
  }
}

// ── List connected boards ─────────────────────────────────────────────────────

/**
 * Returns an array of { address, label } objects for connected boards.
 * Uses arduino-cli for board identification; falls back to native /dev/ scan.
 */
async function listPorts() {
  // Try arduino-cli first (gives board names)
  try {
    const cli = await findCLI();

    let stdout = '';
    try {
      ({ stdout } = await execFileAsync(cli, ['board', 'list', '--format', 'json'], {
        timeout: 15000,
      }));
    } catch (err) {
      // arduino-cli exits non-zero when no boards are connected; stdout still has JSON
      stdout = err.stdout || '';
      if (!stdout) throw new Error('arduino-cli board list failed: ' + err.message);
    }

    let parsed;
    try { parsed = JSON.parse(stdout); } catch (_) { parsed = null; }

    if (parsed) {
      // arduino-cli ≥0.35 returns { detected_ports: [...] }; older returns an array
      const raw = Array.isArray(parsed) ? parsed : (parsed.detected_ports || []);
      const cliPorts = raw
        .filter((p) => p.port && p.port.address)
        .map((p) => {
          const props = p.port.properties || {};
          const protoLabel = p.port.protocol_label || '';
          return {
            address: p.port.address,
            label: p.matching_boards && p.matching_boards[0]
              ? p.matching_boards[0].name
              : (p.port.label || ''),
            // USB serial adapters (the car) vs. Bluetooth / built-in ports
            usb: /usb/i.test(protoLabel) || !!props.vid ||
                 /usb|ttyACM|wch|SLAB/i.test(p.port.address),
          };
        });
      if (cliPorts.length > 0) return cliPorts;
    }
  } catch (_) {
    // arduino-cli not installed or failed — fall through to native scan
  }

  // Fallback: scan /dev/ for USB-serial devices
  return listNativePorts();
}

// ── Sketch management ─────────────────────────────────────────────────────────

const SKETCH_NAME = 'car_sketch';

function getSketchDir() {
  return path.join(os.tmpdir(), SKETCH_NAME);
}

function writeSketch(code) {
  const dir = getSketchDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, SKETCH_NAME + '.ino'), code, 'utf8');
  return dir;
}

// ── Cancellable process runner ────────────────────────────────────────────────

let currentJob = null;   // { aborted: bool, children: Set<ChildProcess> }

function abortError() {
  const err = new Error('Upload stopped.');
  err.aborted = true;
  return err;
}

// Kill a process and everything it spawned (arduino-cli launches avrdude,
// which is the part that usually hangs on a wrong port and holds it open).
function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32') {
      execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
    } else {
      process.kill(-child.pid, 'SIGKILL'); // negative pid = whole process group
    }
  } catch (_) {
    try { child.kill('SIGKILL'); } catch (_) { /* already gone */ }
  }
}

function run(job, cmd, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (job.aborted) return reject(abortError());

    const child = spawn(cmd, args, {
      detached: process.platform !== 'win32', // own process group so we can kill the tree
      windowsHide: true,
    });
    job.children.add(child);

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });

    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);

    const finish = (err) => {
      clearTimeout(timer);
      job.children.delete(child);
      if (job.aborted) return reject(abortError());
      if (!err) return resolve({ stdout, stderr });
      err.stdout = stdout;
      err.stderr = stderr;
      reject(err);
    };

    child.on('error', (err) => finish(err));
    child.on('close', (code) => {
      if (timedOut) {
        return finish(new Error('Timed out after ' + Math.round(timeoutMs / 1000) + ' seconds.'));
      }
      finish(code === 0 ? null : new Error('Exited with code ' + code));
    });
  });
}

/** Stop an in-progress upload. Returns true if there was one to stop. */
function abortUpload() {
  if (!currentJob) return false;
  currentJob.aborted = true;
  currentJob.children.forEach(killTree);
  return true;
}

// ── Compile + Upload ──────────────────────────────────────────────────────────

/**
 * Compile and upload an Arduino sketch to a connected board.
 *
 * @param {string} code   Complete .ino source
 * @param {string} port   Serial port, e.g. /dev/cu.usbserial-1420
 * @param {string} fqbn   Fully-qualified board name, e.g. arduino:avr:nano:cpu=atmega328
 * @param {(step: 'prepare'|'tools'|'compile'|'upload') => void} [onProgress]
 *                        Called as each stage starts ('tools' only on first-time setup)
 * @returns {string} Success message
 */
async function upload(code, port, fqbn, onProgress) {
  if (currentJob) throw new Error('An upload is already in progress.');
  const job = { aborted: false, children: new Set() };
  currentJob = job;
  try {
    return await doUpload(job, code, port, fqbn, onProgress || (() => {}));
  } finally {
    currentJob = null;
  }
}

async function doUpload(job, code, port, fqbn, progress) {
  progress('prepare');
  const cli = await findCLI();
  if (job.aborted) throw abortError();
  const sketchDir = writeSketch(code);

  // ── 1. Ensure arduino:avr core is installed ─────────────────────────────
  // On a brand-new computer this downloads the AVR compiler tools (~100 MB),
  // which can take a few minutes; afterwards it's a quick local check.
  let installed = false;
  try {
    const { stdout } = await run(job, cli, ['core', 'list', '--format', 'json'], 30000);
    installed = /"arduino:avr"/.test(stdout);
  } catch (err) {
    if (err.aborted) throw err;
  }
  if (!installed) {
    progress('tools');
    try {
      await run(job, cli, ['core', 'update-index'], 180000);
      await run(job, cli, ['core', 'install', 'arduino:avr'], 900000);
    } catch (err) {
      if (err.aborted) throw err;
      throw new Error(
        'Could not download the Arduino tools (needed once, the first time you upload).\n' +
        'Check your internet connection and try again.\n\n' +
        (err.stderr || err.stdout || err.message)
      );
    }
  }

  // ── 2. Compile ──────────────────────────────────────────────────────────
  progress('compile');
  try {
    await run(job, cli, ['compile', '--fqbn', fqbn, sketchDir], 120000);
  } catch (err) {
    if (err.aborted) throw err;
    throw new Error(
      'Compile failed:\n' +
      (err.stderr || err.stdout || err.message)
    );
  }

  // ── 3. Upload ───────────────────────────────────────────────────────────
  progress('upload');
  let uploadOut;
  try {
    uploadOut = await run(job, cli, ['upload', '-p', port, '--fqbn', fqbn, sketchDir], 60000);
  } catch (err) {
    if (err.aborted) throw err;
    throw new Error(
      'Upload failed:\n' +
      (err.stderr || err.stdout || err.message) +
      '\n\nCheck that:\n' +
      '  • The correct port is selected\n' +
      '  • The car is plugged in with a data (not charge-only) USB cable\n' +
      '  • No other program is using the port'
    );
  }

  const out = (uploadOut.stdout || '') + (uploadOut.stderr || '');
  return out.trim() || 'Upload complete.';
}

module.exports = { listPorts, upload, abortUpload };
