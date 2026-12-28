// Renderer process — Blockly workspace wiring + button handlers

(function () {
  'use strict';

  // Everything below runs inside startApp(), which waits for the Lexend font (see the
  // bottom of this file).
  function startApp() {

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
      // chip); our fields are white, so swap in a navy arrow to match.
      this.FIELD_DROPDOWN_SVG_ARROW_DATAURI = 'data:image/svg+xml;charset=utf-8,' +
        encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" width="12.71" height="8.79" viewBox="0 0 12.71 8.79">' +
          '<path d="M6.36,7.79a1.43,1.43,0,0,1-1-.42L1.42,3.45a1.44,1.44,0,0,1,0-2c0.56-.56,9.31-0.56,9.87,0a1.44,1.44,0,0,1,0,2L7.37,7.37A1.43,1.43,0,0,1,6.36,7.79Z" fill="#1b2a5c"/>' +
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
      family: "'Lexend', 'Segoe UI', system-ui, sans-serif",
      weight: '500',
      size: 13,
    },
    componentStyles: {
      workspaceBackgroundColour: '#ffffff',
      toolboxBackgroundColour: '#ffffff',
      toolboxForegroundColour: '#1b2a5c',
      flyoutBackgroundColour: '#f2f5fe',
      flyoutForegroundColour: '#1b2a5c',
      flyoutOpacity: 1,
      scrollbarColour: '#c9d1ee',
      scrollbarOpacity: 0.7,
      insertionMarkerColour: '#f6b432',
      insertionMarkerOpacity: 0.5,
      cursorColour: '#5a6cc0',
    },
  });

  var workspace = Blockly.inject('blockly-div', {
    toolbox: window.CAR_TOOLBOX,
    // Load zoom/trash icons from the bundled copy (Blockly's default remote URL is gone, and the app should work offline)
    media: '../node_modules/blockly/media/',
    renderer: 'kid_zelos',
    scrollbars: true,
    trashcan: true,
    zoom: { controls: true, wheel: true, startScale: 1.0, maxScale: 2, minScale: 0.5 },
    grid: { spacing: 26, length: 3, colour: '#e6e9f5', snap: true },
    theme: kidTheme,
    sounds: false,
  });

  // Keep the flyout (block palette) at a fixed scale so it doesn't zoom with the
  // workspace. The scale only changes with the "Bigger blocks" setting.
  var flyoutScale = 1;
  (function () {
    var toolbox = workspace.getToolbox();
    if (!toolbox) return;
    var flyout = typeof toolbox.getFlyout === 'function' ? toolbox.getFlyout() : null;
    if (!flyout) return;
    var fw = typeof flyout.getWorkspace === 'function' ? flyout.getWorkspace() : null;
    if (!fw || !fw.setScale) return;
    var _set = fw.setScale.bind(fw);
    fw.setScale = function () { _set(flyoutScale); };
    // The panel's width must use the same scale, or it stretches when zooming in
    flyout.getFlyoutScale = function () { return flyoutScale; };
  }());

  // When a category opens, tint the flyout with a pastel of that category's colour and
  // slide the program out from under it. Closing the menu slides the program back.
  var FLYOUT_GAP = 24;       // px between the flyout and the nearest block
  var flyoutShift = 0;       // how far the program has been pushed right
  var shiftedScrollX = 0;    // where that left the workspace
  var pressedBlock = false;  // was the last press on a block (program or flyout)?

  // Blockly only lets the program's left edge scroll to the middle of the view, which
  // isn't far enough to clear a wide flyout in a small window. Allow a full view width.
  (function () {
    var metrics = workspace.getMetricsManager();
    var padded = metrics.getPaddedContent_.bind(metrics);
    metrics.getPaddedContent_ = function (view, content) {
      var edges = padded(view, content);
      edges.left = Math.min(edges.left, content.left - view.width);
      return edges;
    };
  }());

  function clearFlyout() {
    var svg = workspace.getToolbox().getFlyout().getWorkspace().getParentSvg();
    var flyoutBox = svg.getBoundingClientRect();
    var view = workspace.getParentSvg().getBoundingClientRect();
    var rects = workspace.getTopBlocks(false).map(function (b) {
      return b.getSvgRoot().getBoundingClientRect();
    }).filter(function (r) { return r.bottom > view.top && r.top < view.bottom; });

    // Pushing right can bring blocks in from off the left edge, so repeat until
    // nothing on screen is under the flyout.
    var push = 0, last;
    do {
      last = push;
      rects.forEach(function (r) {
        if (r.right + last > flyoutBox.left && r.left + last < view.right) {
          push = Math.max(push, flyoutBox.right + FLYOUT_GAP - r.left);
        }
      });
    } while (push > last);
    if (!push) return;   // nothing in the way (or no blocks on screen)
    var before = workspace.scrollX;
    workspace.scroll(before + push, workspace.scrollY);
    shiftedScrollX = workspace.scrollX;
    flyoutShift += shiftedScrollX - before;
  }

  function restoreShift() {
    // Leave the view alone if a block is being pressed or dragged (it would jump out
    // from under the pointer), or if the workspace was scrolled in the meantime.
    if (flyoutShift && !pressedBlock && Math.abs(workspace.scrollX - shiftedScrollX) < 1) {
      workspace.scroll(workspace.scrollX - flyoutShift, workspace.scrollY);
    }
    flyoutShift = 0;
  }

  document.getElementById('blockly-div').addEventListener('pointerdown', function (e) {
    pressedBlock = !!e.target.closest('.blocklyDraggable, .blocklyFlyout');
  }, true);

  (function () {
    var toolbox = workspace.getToolbox();
    var flyout = toolbox.getFlyout();
    var select = toolbox.setSelectedItem.bind(toolbox);
    toolbox.setSelectedItem = function (item) {
      var category = item && window.CAR_TOOLBOX.contents.filter(function (c) {
        return c.name === item.getName();
      })[0];
      if (category) {
        flyout.getWorkspace().getParentSvg().style.setProperty('--category', category.colour);
      }
      select(item);
      restoreShift();   // when switching categories, start over: flyout widths differ
      if (flyout.isVisible()) clearFlyout();
    };
  }());

  // Undo/Redo come from the app's Edit menu (so they also work in number fields);
  // drop Blockly's own shortcuts so one key press doesn't undo twice.
  try {
    Blockly.ShortcutRegistry.registry.unregister(Blockly.ShortcutItems.names.UNDO);
    Blockly.ShortcutRegistry.registry.unregister(Blockly.ShortcutItems.names.REDO);
  } catch (_) { /* already gone */ }

  function addStartBlock() {
    var start = workspace.newBlock('car_start');
    start.initSvg();
    start.render();
    start.moveBy(60, 60);
    return start;
  }

  // ── Catch mistakes early ────────────────────────────────────────────────────
  // Blocks that aren't attached to Start are faded out (disabled). Problems are
  // explained in the Status panel, with a "Show me" link to the block.

  workspace.addChangeListener(Blockly.Events.disableOrphans);

  // The Start block the program runs from: the top-left-most one.
  function mainStart() {
    var tops = workspace.getTopBlocks(true);
    for (var i = 0; i < tops.length; i++) {
      if (tops[i].type === 'car_start') return tops[i];
    }
    return null;
  }

  function findProblems() {
    var problems = [];   // { block, msg, fatal }
    var start = mainStart();

    if (!start) {
      problems.push({ block: null, fatal: true,
        msg: 'There\u2019s no Start block. Drag one in from Control.' });
    } else if (!start.getNextBlock() || start.getNextBlock().type === 'car_end') {
      problems.push({ block: start, fatal: true,
        msg: 'Your program is empty! Snap some blocks under Start.' });
    }

    workspace.getTopBlocks(false).forEach(function (b) {
      if (b === start) return;
      if (b.type === 'car_start') {
        problems.push({ block: b, msg: 'Only one Start block runs. This one will be skipped.' });
      } else {
        problems.push({ block: b, msg: 'This block isn\u2019t connected to Start, so it won\u2019t run.' });
      }
    });

    workspace.getAllBlocks(false).forEach(function (b) {
      if ((b.type === 'car_repeat' || b.type === 'car_loop_forever') && !b.getInputTargetBlock('DO')) {
        problems.push({ block: b, msg: 'Put some blocks inside this loop.' });
      }
    });
    return problems;
  }

  // Point at the block with the problem: select it and scroll it into view.
  function spotlight(block) {
    if (!block || block.isDisposed()) return;
    Blockly.hideChaff();   // close the block menu so it can't cover the block
    workspace.centerOnBlock(block.id);
    block.select();
  }

  var listedProblems = [];   // problems currently listed in the Status panel

  function problemLine(p, cls) {
    var i = listedProblems.push(p) - 1;
    return '<span class="' + cls + '">' + (cls === 'status-error' ? '⚠ ' : '• ') + escHtml(p.msg)
      + (p.block ? ' <a href="#" class="show-me" data-problem="' + i + '">Show me</a>' : '') + '</span>';
  }

  // "Show me" links in the Status panel jump to the block
  document.getElementById('status-output').addEventListener('click', function (e) {
    var link = e.target.closest('.show-me');
    if (!link) return;
    e.preventDefault();
    var p = listedProblems[+link.dataset.problem];
    if (p) spotlight(p.block);
  });

  // Returns false (and explains) if the program can't be built yet.
  function checkProgram() {
    listedProblems = [];
    var problems = findProblems();
    var fatal = problems.filter(function (p) { return p.fatal; })[0];
    if (fatal) {
      clearStatus();
      log(problemLine(fatal, 'status-error'));
      spotlight(fatal.block);
      return false;
    }
    if (problems.length) {
      log('<span class="status-warn">Heads up! Your program will still run, but:</span>');
      problems.forEach(function (p) { log(problemLine(p, 'status-warn')); });
    }
    return true;
  }

  // ── AST extraction ──────────────────────────────────────────────────────────

  function workspaceToAST() {
    var startBlock = mainStart();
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
    clearStatus();
    if (!checkProgram()) return;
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

  // ── Upload progress steps ──────────────────────────────────────────────────

  var STEPS = [
    { id: 'prepare', label: 'Getting ready' },
    { id: 'compile', label: 'Building your code' },
    { id: 'upload',  label: 'Sending to the car' },
    { id: 'done',    label: 'Done!' },
  ];
  var stepState = { current: 'prepare', firstTime: false, failed: false, stopped: false };

  function renderSteps() {
    var idx = STEPS.findIndex(function (s) { return s.id === stepState.current; });
    var html = '<ol class="steps" id="steps">' + STEPS.map(function (s, i) {
      var cls = i < idx || (stepState.current === 'done') ? 'done'
              : i === idx ? (stepState.failed || stepState.stopped ? 'failed' : 'active') : '';
      var mark = cls === 'done' ? '✓' : cls === 'failed' ? (stepState.stopped ? '■' : '!') : (cls === 'active' ? '' : String(i + 1));
      var label = s.label;
      if (s.id === 'prepare' && stepState.firstTime) {
        label += '<small>First time on this computer: downloading the Arduino tools. This can take a few minutes.</small>';
      }
      return '<li class="' + cls + '"><span class="dot">' + mark + '</span><span>' + label + '</span></li>';
    }).join('') + '</ol>';
    var el = document.getElementById('steps');
    if (el) el.outerHTML = html;
    else statusOutput.insertAdjacentHTML('afterbegin', html);
    showTab('status');
  }

  window.electronAPI.onUploadProgress(function (step) {
    if (step === 'tools') { stepState.firstTime = true; step = 'prepare'; }
    stepState.current = step;
    renderSteps();
  });

  document.getElementById('btn-upload').addEventListener('click', async function () {
    clearStatus();
    if (!checkProgram()) return;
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
    stepState = { current: 'prepare', firstTime: false, failed: false, stopped: false };
    renderSteps();

    var result;
    try {
      result = await window.electronAPI.uploadToArduino({ ast: ast, port: port, fqbn: FQBN });
    } catch (e) {
      result = { ok: false, error: e.message };
    }

    btnAbort.style.display = 'none';
    btnUpload.style.display = '';

    if (result.aborted) {
      stepState.stopped = true;
      renderSteps();
      log('<span class="status-warn">Upload stopped. Check the port, then try again.</span>');
    } else if (result.ok) {
      stepState.current = 'done';
      renderSteps();
      log('<span class="status-ok">✔ Your car is ready to run!</span>');
    } else {
      stepState.failed = true;
      renderSteps();
      log('<span class="status-error">That didn\u2019t work:</span>');
      log('<pre class="err-detail">' + escHtml(result.error) + '</pre>');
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
    window.electronAPI.abortUpload();
  });

  // ── Saving, opening & auto-save ─────────────────────────────────────────────

  var AUTOSAVE_KEY = 'starling.autosave.v1';
  var SETTINGS_KEY = 'starling.settings.v1';
  var FILE_FORMAT  = 'starling-program';

  var currentPath = null;   // file the program was last opened from / saved to
  var untitledName = '';    // name typed in before the program is first saved
  var dirty = false;        // changed since last save to that file
  var loading = false;      // ignore change events while loading a program

  var fileNameEl = document.getElementById('file-name');
  var saveStateEl = document.getElementById('save-state');
  var btnUndo = document.getElementById('wb-undo');
  var btnRedo = document.getElementById('wb-redo');

  function store(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {} }
  function recall(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (_) { return null; } }

  function baseName(p) {
    return p ? p.split(/[\\/]/).pop().replace(/\.starling$/i, '') : '';
  }

  function displayName() {
    return baseName(currentPath) || untitledName || 'Untitled program';
  }

  function updateFileInfo(justSaved) {
    var name = displayName();
    if (document.activeElement !== fileNameEl) fileNameEl.value = name;
    fileNameEl.size = Math.max(8, Math.min(40, name.length + 1));
    saveStateEl.className = justSaved ? 'saved' : '';
    saveStateEl.textContent = justSaved ? '✓ Saved' : (dirty && currentPath ? '· not saved to file yet' : '');
    document.title = name + ' — Starling Robotics';
  }

  function updateUndoButtons() {
    btnUndo.disabled = workspace.getUndoStack().length === 0;
    btnRedo.disabled = workspace.getRedoStack().length === 0;
  }

  function serialize() {
    return { format: FILE_FORMAT, version: 1, workspace: Blockly.serialization.workspaces.save(workspace) };
  }

  function loadProgram(data) {
    if (!data || data.format !== FILE_FORMAT || typeof data.workspace !== 'object') {
      throw new Error('This doesn’t look like a Starling program file.');
    }
    var backup = Blockly.serialization.workspaces.save(workspace);
    loading = true;
    try {
      Blockly.serialization.workspaces.load(data.workspace, workspace);
    } catch (e) {
      Blockly.serialization.workspaces.load(backup, workspace);
      throw new Error('This program uses blocks this app doesn’t know, so it couldn’t be opened.');
    } finally {
      loading = false;
    }
    workspace.clearUndo();
  }

  var autosaveTimer = null;
  function autosaveSoon() {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(function () {
      store(AUTOSAVE_KEY, { program: serialize(), path: currentPath, name: untitledName, dirty: dirty });
    }, 400);
  }

  workspace.addChangeListener(function (e) {
    updateUndoButtons();
    if (e.isUiEvent || loading) return;
    if (!dirty) { dirty = true; updateFileInfo(); }
    autosaveSoon();
  });

  async function saveProgram(saveAs) {
    var result = await window.electronAPI.saveFile({
      content: JSON.stringify(serialize(), null, 2),
      filePath: currentPath,
      saveAs: !!saveAs,
      suggestedName: baseName(currentPath) || untitledName || 'My program',
    });
    if (result.ok) {
      currentPath = result.filePath;
      untitledName = '';
      dirty = false;
      updateFileInfo(true);
      autosaveSoon();
      setTimeout(function () { if (!dirty) updateFileInfo(); }, 2500);
    } else if (!result.canceled) {
      clearStatus();
      log('<span class="status-error">⚠ Couldn’t save: ' + escHtml(result.error) + '</span>');
    }
  }

  function okToReplace(what) {
    if (!dirty || !mainStart() || workspace.getAllBlocks(false).length <= 1) return true;
    return window.confirm(what + '\n\nYour current program hasn’t been saved to a file. '
      + 'It will be replaced (you can still Undo after starting over).');
  }

  async function openProgram() {
    if (!okToReplace('Open a different program?')) return;
    var result = await window.electronAPI.openFile();
    if (result.canceled) return;
    try {
      if (!result.ok) throw new Error(result.error);
      Blockly.hideChaff();
      loadProgram(JSON.parse(result.content));
      currentPath = result.filePath;
      untitledName = '';
      dirty = false;
      updateFileInfo();
      autosaveSoon();
      workspace.scrollCenter();
    } catch (e) {
      clearStatus();
      log('<span class="status-error">⚠ Couldn’t open that file. ' + escHtml(e.message) + '</span>');
    }
  }

  function newProgram() {
    if (!window.confirm('Start over with a new, empty program?'
        + (dirty && currentPath ? '\n\nChanges that aren’t saved to your file will be cleared.' : '')
        + '\n\n(You can press Undo to get it back.)')) return;
    Blockly.hideChaff();
    Blockly.Events.setGroup(true);
    workspace.clear();
    addStartBlock();
    Blockly.Events.setGroup(false);
    currentPath = null;
    untitledName = '';
    dirty = false;
    updateFileInfo();
    autosaveSoon();
  }

  // ── Rename by typing in the name box ────────────────────────────────────────

  function cleanName(name) {
    return String(name || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s.]+/, '').trim().slice(0, 80);
  }

  var renaming = false;
  async function commitName() {
    if (renaming) return;
    var name = cleanName(fileNameEl.value);
    if (!name || name === displayName()) { updateFileInfo(); return; }
    if (currentPath) {
      renaming = true;
      var r = await window.electronAPI.renameFile({ filePath: currentPath, newName: name });
      renaming = false;
      if (r.ok) {
        currentPath = r.filePath;
      } else if (r.missing) {
        currentPath = null;          // file is gone: keep the name, save again later
        untitledName = name;
      } else {
        clearStatus();
        log('<span class="status-error">⚠ Couldn\u2019t rename: ' + escHtml(r.error) + '</span>');
      }
    } else {
      untitledName = name;
    }
    updateFileInfo();
    autosaveSoon();
  }

  fileNameEl.addEventListener('focus', function () { fileNameEl.select(); });
  fileNameEl.addEventListener('input', function () {
    fileNameEl.size = Math.max(8, Math.min(40, fileNameEl.value.length + 1));
  });
  fileNameEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); fileNameEl.blur(); }
    else if (e.key === 'Escape') { fileNameEl.value = displayName(); fileNameEl.blur(); }
  });
  fileNameEl.addEventListener('blur', commitName);

  function undoRedo(redo) {
    var a = document.activeElement;
    // Inside a number box, undo the typing instead of the last block move
    if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) {
      document.execCommand(redo ? 'redo' : 'undo');
      return;
    }
    Blockly.hideChaff();
    workspace.undo(!!redo);
  }

  var isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
  var mod = isMac ? '⌘' : 'Ctrl+';
  document.getElementById('wb-new').title  = 'Start over (' + mod + 'N)';
  document.getElementById('wb-open').title = 'Open a saved program (' + mod + 'O)';
  document.getElementById('wb-save').title = 'Save to a file (' + mod + 'S)';
  btnUndo.title = 'Undo (' + mod + 'Z)';
  btnRedo.title = 'Redo (' + (isMac ? '⇧⌘Z' : 'Ctrl+Shift+Z') + ')';

  document.getElementById('wb-new').addEventListener('click', newProgram);
  document.getElementById('wb-open').addEventListener('click', openProgram);
  document.getElementById('wb-save').addEventListener('click', function () { saveProgram(false); });
  btnUndo.addEventListener('click', function () { undoRedo(false); });
  btnRedo.addEventListener('click', function () { undoRedo(true); });

  window.electronAPI.onMenu(function (cmd) {
    if (document.getElementById('settings').open) return;
    if (cmd === 'new') newProgram();
    else if (cmd === 'open') openProgram();
    else if (cmd === 'save') saveProgram(false);
    else if (cmd === 'saveAs') saveProgram(true);
    else if (cmd === 'undo') undoRedo(false);
    else if (cmd === 'redo') undoRedo(true);
    else if (cmd === 'settings') openSettings();
  });

  // ── Teacher settings ────────────────────────────────────────────────────────

  var DEFAULT_SETTINGS = { showCode: true, large: false, checkUpdates: true, showToolbar: true };
  var settings = Object.assign({}, DEFAULT_SETTINGS, recall(SETTINGS_KEY) || {});
  var settingsDialog = document.getElementById('settings');
  var setShowCode = document.getElementById('set-show-code');
  var setLarge    = document.getElementById('set-large');
  var setUpdates  = document.getElementById('set-updates');
  var setToolbar  = document.getElementById('set-toolbar');

  function applySettings() {
    document.getElementById('btn-run').hidden = !settings.showCode;
    document.querySelector('.tab[data-tab="code"]').hidden = !settings.showCode;
    if (!settings.showCode) showTab('status');

    document.getElementById('workbar').hidden = !settings.showToolbar;
    document.getElementById('btn-settings-hdr').hidden = settings.showToolbar;

    document.body.classList.toggle('large', settings.large);
    flyoutScale = settings.large ? 1.3 : 1;
    workspace.setScale(settings.large ? 1.3 : 1);
    var toolbox = workspace.getToolbox();
    if (toolbox && toolbox.getFlyout() && toolbox.getFlyout().isVisible()) {
      toolbox.refreshSelection();
      clearFlyout();
    }
    Blockly.svgResize(workspace);
  }

  function openSettings() {
    if (settingsDialog.open) return;
    setShowCode.checked = settings.showCode;
    setLarge.checked = settings.large;
    setUpdates.checked = settings.checkUpdates;
    setToolbar.checked = settings.showToolbar;
    settingsDialog.showModal();
  }
  document.getElementById('wb-settings').addEventListener('click', openSettings);
  document.getElementById('btn-settings-hdr').addEventListener('click', openSettings);
  [setShowCode, setLarge, setUpdates, setToolbar].forEach(function (el) {
    el.addEventListener('change', function () {
      settings = { showCode: setShowCode.checked, large: setLarge.checked,
                   checkUpdates: setUpdates.checked, showToolbar: setToolbar.checked };
      store(SETTINGS_KEY, settings);
      applySettings();
    });
  });

  // ── Version & update notice ─────────────────────────────────────────────────

  var versionInfo = document.getElementById('version-info');
  var banner = document.getElementById('update-banner');
  var latestUrl = null;

  window.electronAPI.getVersion().then(function (v) {
    versionInfo.textContent = 'Starling Robotics version ' + v;
  });

  async function checkForUpdate(manual) {
    if (manual) versionInfo.textContent = 'Checking…';
    var r = await window.electronAPI.checkForUpdate();
    if (r.ok && r.newer) {
      latestUrl = r.url;
      document.getElementById('update-version').textContent = r.latest;
      banner.hidden = false;
      Blockly.svgResize(workspace);
    }
    if (manual) {
      var v = await window.electronAPI.getVersion();
      versionInfo.textContent = !r.ok ? 'Couldn’t check (are you online?)'
        : r.newer ? 'Version ' + r.latest + ' is available!'
        : 'Version ' + v + ' is the newest.';
    }
  }

  document.getElementById('check-now').addEventListener('click', function () { checkForUpdate(true); });
  document.getElementById('update-download').addEventListener('click', function () {
    if (latestUrl) window.electronAPI.openRelease(latestUrl);
  });
  document.getElementById('update-later').addEventListener('click', function () {
    banner.hidden = true;
    Blockly.svgResize(workspace);
  });

  // ── Startup ─────────────────────────────────────────────────────────────────

  // Reopen whatever was on screen last time; otherwise start with a Start block.
  (function restore() {
    var saved = recall(AUTOSAVE_KEY);
    if (saved && saved.program) {
      try {
        loadProgram(saved.program);
        currentPath = saved.path || null;
        untitledName = saved.name || '';
        dirty = !!saved.dirty;
      } catch (_) {
        workspace.clear();
      }
    }
    if (!workspace.getAllBlocks(false).length) addStartBlock();
    workspace.clearUndo();
  }());

  applySettings();
  updateFileInfo();
  updateUndoButtons();
  if (settings.checkUpdates) setTimeout(function () { checkForUpdate(false); }, 3000);

  // Scan for the car as soon as the app opens
  updateButtons();
  refreshPorts(false);

  }

  // Blockly measures each block's text once, when it first draws the block. The app's
  // fonts use font-display: swap, so if Blockly starts before Lexend has loaded it sizes
  // the blocks for the fallback font, and the wider Lexend text then gets cut off
  // ("Move forward for ... seconds" etc.). Wait for the block font before starting,
  // with a timeout so a missing font can never stop the app from opening.
  var started = false;
  function go() {
    if (started) return;
    started = true;
    startApp();
  }
  if (document.fonts && document.fonts.load) {
    Promise.all(['500', '600', '700'].map(function (w) {
      return document.fonts.load(w + " 13px 'Lexend'");
    })).then(go, go);
    setTimeout(go, 3000);
  } else {
    go();
  }
})();
