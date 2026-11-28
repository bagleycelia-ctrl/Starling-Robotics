// Renderer process — Blockly workspace wiring + button handlers

(function () {
  'use strict';

  // ── Blockly workspace ───────────────────────────────────────────────────────

  // Snap radius for connecting blocks. Widening this beyond stock Blockly's default
  // was tried (to make big C-shaped loop blocks easier to land), but a wide radius
  // lets a DISTANT connection (e.g. the top of a short stack) outrank the intended
  // one when inserting a tall block between two already-connected blocks — Blockly
  // then splices it in at the wrong spot instead of failing safely. 48px is as far
  // as this goes without loop blocks starting to jump to the wrong connection.
  Blockly.config.snapRadius = 48;
  Blockly.config.connectingSnapRadius = 48;

  // Rounder block corners than stock Zelos, for a bubblier overall shape.
  class KidConstantProvider extends Blockly.zelos.ConstantProvider {
    constructor() {
      super();
      this.CORNER_RADIUS = 10;
      // Stock Zelos ships a white dropdown arrow (meant to sit on a dark field
      // chip); our fields are cream, so swap in a navy arrow to match.
      this.FIELD_DROPDOWN_SVG_ARROW_DATAURI = 'data:image/svg+xml;charset=utf-8,' +
        encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" width="12.71" height="8.79" viewBox="0 0 12.71 8.79">' +
          '<path d="M6.36,7.79a1.43,1.43,0,0,1-1-.42L1.42,3.45a1.44,1.44,0,0,1,0-2c0.56-.56,9.31-0.56,9.87,0a1.44,1.44,0,0,1,0,2L7.37,7.37A1.43,1.43,0,0,1,6.36,7.79Z" fill="#204057"/>' +
          '</svg>'
        );
    }
  }
  class KidRenderer extends Blockly.zelos.Renderer {
    makeConstants_() {
      return new KidConstantProvider();
    }
  }
  Blockly.blockRendering.register('kid_zelos', KidRenderer);

  var kidTheme = Blockly.Theme.defineTheme('carKid', {
    base: Blockly.Themes.Classic,
    fontStyle: {
      family: "'Karla', 'Chalkboard SE', sans-serif",
      weight: '700',
      size: 13,
    },
    componentStyles: {
      workspaceBackgroundColour: '#EAF6F8',
      toolboxBackgroundColour: '#C5E7EC',
      toolboxForegroundColour: '#204057',
      flyoutBackgroundColour: '#FDF6E3',
      flyoutForegroundColour: '#204057',
      flyoutOpacity: 1,
      scrollbarColour: '#8AD0D8',
      scrollbarOpacity: 0.7,
      insertionMarkerColour: '#E9C258',
      insertionMarkerOpacity: 0.5,
      cursorColour: '#2F91A3',
    },
  });

  var workspace = Blockly.inject('blockly-div', {
    toolbox: window.CAR_TOOLBOX,
    renderer: 'kid_zelos',
    scrollbars: true,
    trashcan: true,
    zoom: { controls: true, wheel: true, startScale: 1.0, maxScale: 2, minScale: 0.5 },
    grid: { spacing: 26, length: 3, colour: '#CBEAEF', snap: true },
    theme: kidTheme,
    sounds: false,
  });

  // Keep the flyout (block palette) at a fixed scale so it doesn't zoom with the workspace
  (function () {
    var toolbox = workspace.getToolbox();
    if (!toolbox) return;
    var flyout = typeof toolbox.getFlyout === 'function' ? toolbox.getFlyout() : null;
    if (!flyout) return;
    var fw = typeof flyout.getWorkspace === 'function' ? flyout.getWorkspace() : null;
    if (!fw || !fw.setScale) return;
    var _set = fw.setScale.bind(fw);
    fw.setScale = function () { _set(1); };
  }());

  // Pre-populate workspace with a Start block so kids aren't staring at nothing
  var startXml = `
    <xml>
      <block type="car_start" x="60" y="60"></block>
    </xml>`;
  Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(startXml), workspace);

  // ── AST extraction ──────────────────────────────────────────────────────────

  function workspaceToAST() {
    // Find the start block (hat block with no previous)
    var allBlocks = workspace.getAllBlocks(false);
    var startBlock = null;
    for (var i = 0; i < allBlocks.length; i++) {
      if (allBlocks[i].type === 'car_start') {
        startBlock = allBlocks[i];
        break;
      }
    }
    if (!startBlock) {
      throw new Error('No Start block found. Drag a Start block onto the workspace.');
    }

    var body = [];
    var current = startBlock.getNextBlock();
    while (current && current.type !== 'car_end') {
      var node = blockToNode(current);
      if (node) body.push(node);
      current = current.getNextBlock();
    }

    if (body.length === 0) {
      throw new Error('Your program has no instructions. Add some blocks between Start and End!');
    }

    return { type: 'program', body: body };
  }

  function statementsToNodes(firstBlock) {
    var nodes = [];
    var current = firstBlock;
    while (current) {
      var node = blockToNode(current);
      if (node) nodes.push(node);
      current = current.getNextBlock();
    }
    return nodes;
  }

  function blockToNode(block) {
    switch (block.type) {
      case 'car_move_forward':
        return { type: 'move_forward', duration: +block.getFieldValue('DURATION') };

      case 'car_move_backward':
        return { type: 'move_backward', duration: +block.getFieldValue('DURATION') };

      case 'car_turn_left':
        return { type: 'turn_left' };

      case 'car_turn_right':
        return { type: 'turn_right' };

      case 'car_turn_around':
        return { type: 'turn_around' };

      case 'car_turn_left_for':
        return { type: 'turn_left_for', duration: +block.getFieldValue('DURATION') };

      case 'car_turn_right_for':
        return { type: 'turn_right_for', duration: +block.getFieldValue('DURATION') };

      case 'car_wait':
        return { type: 'wait', duration: +block.getFieldValue('DURATION') };

      case 'car_set_speed':
        return { type: 'set_speed', level: +block.getFieldValue('LEVEL') };

      case 'car_repeat':
        return { type: 'repeat', times: +block.getFieldValue('TIMES'), body: statementsToNodes(block.getInputTargetBlock('DO')) };

      case 'car_loop_forever':
        return { type: 'loop_forever', body: statementsToNodes(block.getInputTargetBlock('DO')) };

      case 'car_light_on':
        return { type: 'light_on' };

      case 'car_light_off':
        return { type: 'light_off' };

      case 'car_light_flash':
        return { type: 'light_flash', times: +block.getFieldValue('TIMES') };

      default:
        return null;
    }
  }

  // ── UI helpers ──────────────────────────────────────────────────────────────

  var codeOutput   = document.getElementById('code-output');
  var statusOutput = document.getElementById('status-output');
  var tabs         = document.querySelectorAll('.tab');

  function showTab(name) {
    tabs.forEach(function (t) { t.classList.toggle('active', t.dataset.tab === name); });
    codeOutput.style.display   = (name === 'code')   ? '' : 'none';
    statusOutput.style.display = (name === 'status') ? '' : 'none';
  }

  tabs.forEach(function (t) {
    t.addEventListener('click', function () { showTab(t.dataset.tab); });
  });

  function log(html) {
    statusOutput.innerHTML += html + '<br>';
    statusOutput.scrollTop = statusOutput.scrollHeight;
    showTab('status');
  }

  function clearStatus() {
    statusOutput.innerHTML = '';
  }

  // Arduino Nano, new bootloader (fixed — no board picker)
  var FQBN = 'arduino:avr:nano:cpu=atmega328';

  var btnRun    = document.getElementById('btn-run');
  var btnUpload = document.getElementById('btn-upload');
  var btnPorts  = document.getElementById('btn-ports');
  var btnAbort  = document.getElementById('btn-abort');
  var portSelect = document.getElementById('port-select');

  var busy = false;

  // Upload is only clickable when a port is selected and nothing else is running.
  function updateButtons() {
    btnRun.disabled    = busy;
    btnPorts.disabled  = busy;
    portSelect.disabled = busy;
    btnUpload.disabled = busy || !portSelect.value;
    btnUpload.title = portSelect.value ? '' : 'No car detected. Plug in the car and click "Detect Ports".';
  }

  function setButtons(enabled) {
    busy = !enabled;
    updateButtons();
  }

  portSelect.addEventListener('change', updateButtons);

  // ── Port detection ──────────────────────────────────────────────────────────

  // Pick the port most likely to be the car: a USB serial adapter
  // (e.g. /dev/cu.usbserial-1420, cu.wchusbserial…), never Bluetooth/debug ports.
  function pickPort(ports) {
    var serial = ports.filter(function (p) {
      return p.usb && /serial/i.test(p.address + ' ' + (p.label || ''));
    });
    if (serial.length) return serial[0].address;
    var usb = ports.filter(function (p) { return p.usb; });
    if (usb.length) return usb[0].address;
    return '';
  }

  var lastPortKey = '';
  var scanning = false;

  // quiet = background re-scan: no log output, doesn't lock the buttons.
  async function refreshPorts(quiet) {
    if (scanning) return;
    scanning = true;
    if (!quiet) {
      setButtons(false);
      clearStatus();
      log('<span class="status-info"><span class="spinner"></span>Scanning for Arduino boards…</span>');
    }

    try {
      var result;
      try {
        var timeout = new Promise(function (_, reject) {
          setTimeout(function () { reject(new Error('Scan timed out after 5 seconds.')); }, 5000);
        });
        result = await Promise.race([window.electronAPI.getPorts(), timeout]);
      } catch (e) {
        if (!quiet) log('<span class="status-error">⚠ Port scan error: ' + escHtml(e.message) + '</span>');
        return;
      }

      if (!result.ok) {
        if (!quiet) {
          log('<span class="status-error">⚠ Could not list ports: ' + escHtml(result.error) + '</span>');
          log('<span class="status-warn">Make sure Arduino CLI is installed and in your PATH.<br>'
            + 'Install: <code>brew install arduino-cli</code> or visit arduino.cc/en/software</span>');
        }
        return;
      }

      var ports = result.ports;
      var key = ports.map(function (p) { return p.address; }).join('|');

      // Only rebuild the dropdown when the set of ports actually changed,
      // so a background scan doesn't disturb the user's selection.
      if (key !== lastPortKey || !quiet) {
        lastPortKey = key;
        var previous = portSelect.value;

        portSelect.innerHTML = '<option value="">-- select port --</option>';
        ports.forEach(function (p) {
          var opt = document.createElement('option');
          opt.value = p.address;
          opt.textContent = p.address + (p.label ? '  (' + p.label + ')' : '');
          portSelect.appendChild(opt);
        });

        var stillThere = ports.some(function (p) { return p.address === previous; });
        portSelect.value = stillThere ? previous : pickPort(ports);
      }

      if (!quiet) {
        if (ports.length === 0) {
          log('<span class="status-warn">No Arduino boards detected. Plug in your car and click "Detect Ports".</span>');
        } else if (!portSelect.value) {
          log('<span class="status-warn">Found ' + ports.length + ' port(s), but none look like the car. '
            + 'Plug in the car, or choose a port from the list.</span>');
        } else {
          log('<span class="status-ok">✔ Found ' + ports.length + ' port(s). Selected: ' + escHtml(portSelect.value) + '</span>');
        }
      }
    } finally {
      scanning = false;
      if (!quiet) setButtons(true);
      else updateButtons();
    }
  }

  btnPorts.addEventListener('click', function () { refreshPorts(false); });

  // Keep watching for the car being plugged in / unplugged.
  setInterval(function () {
    if (!busy) refreshPorts(true);
  }, 4000);

  // ── Generate Code (code preview) ──────────────────────────────────────────

  document.getElementById('btn-run').addEventListener('click', async function () {
    var ast;
    try {
      ast = workspaceToAST();
    } catch (e) {
      clearStatus();
      log('<span class="status-error">⚠ ' + escHtml(e.message) + '</span>');
      return;
    }

    setButtons(false);

    var result = await window.electronAPI.generateCode(ast);

    if (result.ok) {
      codeOutput.textContent = result.code;
      showTab('code');
    } else {
      clearStatus();
      log('<span class="status-error">⚠ Code generation failed:<br>' + escHtml(result.error) + '</span>');
    }

    setButtons(true);
  });

  // ── Upload to Car ───────────────────────────────────────────────────────────

  document.getElementById('btn-upload').addEventListener('click', async function () {
    var ast;
    try {
      ast = workspaceToAST();
    } catch (e) {
      clearStatus();
      log('<span class="status-error">⚠ ' + escHtml(e.message) + '</span>');
      return;
    }

    var port = portSelect.value;
    if (!port) {
      clearStatus();
      log('<span class="status-error">⚠ No port selected. Click "Detect Ports" first, then choose your Arduino.</span>');
      return;
    }

    setButtons(false);
    btnUpload.style.display = 'none';
    btnAbort.style.display = '';
    btnAbort.disabled = false;
    clearStatus();
    log('<span class="status-info"><span class="spinner"></span>Compiling and uploading…</span>');
    log('<span class="status-info">(The very first upload on a computer can take a few minutes while it downloads the Arduino tools.)</span>');

    var result;
    try {
      result = await window.electronAPI.uploadToArduino({ ast: ast, port: port, fqbn: FQBN });
    } catch (e) {
      result = { ok: false, error: e.message };
    }

    btnAbort.style.display = 'none';
    btnUpload.style.display = '';

    if (result.aborted) {
      log('<span class="status-warn">■ Upload stopped. Check the port, then try again.</span>');
    } else if (result.ok) {
      log('<span class="status-ok">✔ Upload complete! Your car is ready to run.</span>');
      if (result.message) {
        log('<span class="status-info">' + escHtml(result.message) + '</span>');
      }
    } else {
      log('<span class="status-error">✖ Upload failed:</span>');
      log('<pre style="color:#ef9a9a;font-size:0.75rem">' + escHtml(result.error) + '</pre>');
      log('<span class="status-warn">Tip: Check that the correct port is selected.</span>');
    }

    setButtons(true);
  });

  // ── Utility ─────────────────────────────────────────────────────────────────

  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ── Stop Upload ─────────────────────────────────────────────────────────────

  btnAbort.addEventListener('click', function () {
    btnAbort.disabled = true;
    log('<span class="status-info">Stopping…</span>');
    window.electronAPI.abortUpload();
  });

  // Scan for the car as soon as the app opens
  updateButtons();
  refreshPorts(false);

})();
