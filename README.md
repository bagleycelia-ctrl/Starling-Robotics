# Starling Robotic Cars

A block-based programming app for controlling an Arduino robot car using Blockly and Electron.

## Features
- Drag-and-drop block programming
- Arduino code generation
- Upload support for Arduino-compatible boards (uno and nanos)

## Development

```bash
npm install
npm start
```

## Building downloadable installers

```bash
npm run dist:mac   # dist/<name>-mac-arm64.dmg (Apple Silicon) and -mac-x64.dmg (Intel)
npm run dist:win   # dist/<name>-win-x64.exe (Windows installer)
npm run dist       # both
```

Both can be built from a Mac. Each build bundles its own copy of `arduino-cli`
(downloaded and checksum-verified into `vendor/` by `scripts/fetch-arduino-cli.js`),
so the people you send it to don't need to install anything else. The first upload on
a new computer downloads the Arduino AVR tools (about 100 MB, needs internet), so it
takes a few minutes. After that, uploads are quick.

### Installing on other computers

The app isn't signed with a paid Apple or Microsoft certificate, so each system shows
a warning the first time:

- **Mac:** open the `.dmg` and drag the app into Applications. The first time you open
  it, macOS says it can't verify the developer. Click **Done**, then go to
  **System Settings → Privacy & Security**, scroll down, and click **Open Anyway**.
  You only need to do this once.
- **Windows:** run the `.exe`. If "Windows protected your PC" appears, click
  **More info → Run anyway**. It installs and adds a desktop shortcut. Most cars use a
  CH340 USB chip; Windows 10/11 usually installs its driver automatically when the car
  is plugged in.

## Project Structure
- `electron/` - Electron app shell and browser window
- `src/` - Blockly blocks, renderer, code generation, and uploader logic
- `scripts/` - dev launcher and the arduino-cli download script used for builds
