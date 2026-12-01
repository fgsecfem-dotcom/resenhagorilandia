// Ilha do Resenha (processo principal): janela transparente por cima do jogo, atalho de segurar e detecção do jogo.
// No Windows, o detector também atende ao modo jogo, mesmo com a ilha desligada.
const path = require('path');
const { spawn } = require('child_process');
const os = require('os');
const { isGame, vkFor, validKey, place, snap, createHold } = require('./detect');

const startWindowsHelper = () => spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'helper.ps1')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
const startForegroundHelper = () => spawn(path.join(__dirname, 'foreground.exe'), [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
const SHRINK_DELAY = 250, IDLE_DESTROY_MS = 20000;

function createOverlay({ BrowserWindow, globalShortcut, screen, ipcMain, getMain, isTest,
  platform = process.platform, startHelper = startForegroundHelper,
  setRendererPriority = (pid, on, previous) => {
    if (!on) { os.setPriority(pid, previous); return; }
    const rank = os.getPriority(pid);
    os.setPriority(pid, Math.max(rank, os.constants.priority.PRIORITY_BELOW_NORMAL));
    return rank;
  },
}) {
  const enabledPlatform = platform === 'win32';
  let cfg = { enabled: false, gameModeEnabled: true, key: '`', mode: 'jogos', fullscreen: false, games: [], corner: 'tc', perGame: {}, opacity: 85, musicRest: 'sempre', reduceMotion: false, hintsLeft: 3 };
  let helper = null, helperReady = false, waiters = [], holdTimer = null, lastToggle = 0, retryTimer = null, retrySpent = false;
  let win = null, fg = null, active = false, gameMode = false, priorityPid = 0, priorityBefore = 0, demo = false, demoTimer = null, registered = '', idleTimer = null, shrinkTimer = null;
  let size = { w: 0, h: 0 }, cache = {}, dragBase = null, anchorSent = '';
  const wantsHelper = () => enabledPlatform && (demo || (!isTest && (cfg.enabled || cfg.gameModeEnabled)));

  // ---- leitor do Windows: envia foco e mudanças de geometria por evento ----
  function dropHelper(p) {
    if (helper !== p) return;
    helper = null; helperReady = false;
    for (const w of waiters.splice(0)) { clearTimeout(w.timer); w.fn(null); }
    try { p.stdin.end(); p.kill(); } catch {}
    fg = null; hold.cancel(); decide();
  }
  function ensureHelper() {
    if (helper || !enabledPlatform) return;
    let p;
    try { p = helper = startHelper(); } catch { return; }
    let buf = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      if (helper !== p) return;
      buf += d; let i;
      while (helper === p && (i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1); onLine(line);
      }
    });
    const gone = (error) => {
      if (helper !== p) return;
      dropHelper(p);
      if (!retrySpent && wantsHelper() && !['ENOENT', 'EACCES'].includes(error?.code)) {
        retrySpent = true; retryTimer = setTimeout(ensureHelper, 2000);
      }
    };
    p.on('exit', () => gone()); p.on('error', gone); p.stdout.on('error', gone); p.stdin.on('error', gone);
    ask('ping', (l) => {
      if (helper !== p) return;
      if (!l) return gone();
      helperReady = true; retrySpent = false; write('fg'); emit({ type: 'helper-ready', ready: true });
    });
  }
  function stopHelper() { clearTimeout(retryTimer); retryTimer = null; if (helper) dropHelper(helper); }
  function write(cmd) { try { helper?.stdin.write(cmd + '\n'); } catch {} }
  function onLine(line) {
    if (line.startsWith('fg|')) {
      if (!helperReady) return;
      const [pid, fs, l, t, r, b, exe] = line.slice(3).split('|');
      if (fg?.pid !== +pid || fg?.exe !== exe) { hold.cancel(); dragBase = null; }
      fg = exe ? { pid: +pid, fs: fs === '1', rect: { l: +l, t: +t, r: +r, b: +b }, exe, name: path.win32.basename(exe).toLowerCase(), self: +pid === process.pid } : null;
      decide(); return;
    }
    const i = waiters.findIndex((w) => w.test(line));
    if (i >= 0) { const [w] = waiters.splice(i, 1); clearTimeout(w.timer); w.fn(line); }
  }
  function ask(cmd, fn) {
    if (!helper) return fn(null);
    const prefix = cmd.split(' ')[0];
    const test = prefix === 'w' ? (l) => l === 'up' : prefix === 'ping' ? (l) => l === 'pong' : (l) => l.startsWith(prefix + '|');
    const w = { test, fn, timer: setTimeout(() => { waiters = waiters.filter((x) => x !== w); fn(null); }, prefix === 'w' ? 31000 : 3500) };
    waiters.push(w); write(cmd);
  }
  function stopKeyWatch() {
    waiters = waiters.filter((w) => { if (!w.test('up')) return true; clearTimeout(w.timer); return false; });
    if (helperReady) write('cancel-key');
  }

  // ---- atalho de segurar ----
  const hold = createHold({
    tolerance: 300,
    watch: () => {
      const vk = vkFor(cfg.key);
      if (!helperReady || vk == null) return; // sem o ajudante: alternar (ver press)
      ask('w ' + vk, () => hold.released());
    },
    onHold: () => { setInteractive(true); clearTimeout(holdTimer); holdTimer = setTimeout(() => hold.cancel(), 35000); toWin({ k: 'hold' }); emit({ type: 'hold' }); }, // 35 s: rede de segurança contra tecla presa
    onRelease: () => { clearTimeout(holdTimer); stopKeyWatch(); dragBase = null; setInteractive(false); toWin({ k: 'release' }); emit({ type: 'release' }); },
  });
  let toggleTimer = null;
  function onKey() {
    if (!win) return;
    if (!helperReady) { // plano B (demo sem ajudante): aperta uma vez abre, aperta de novo fecha; ignora a repetição da tecla segurada
      const now = Date.now(); if (now - lastToggle < 250) { lastToggle = now; return; } lastToggle = now;
      clearTimeout(toggleTimer);
      if (hold.holding) return hold.cancel();
      hold.press(); toggleTimer = setTimeout(() => hold.cancel(), 8000); return;
    }
    hold.press();
  }

  // ---- janela ----
  function emit(ev) { const m = getMain(); if (m && !m.isDestroyed()) m.webContents.send('overlay:event', ev); }
  function toWin(msg) { if (msg.k !== 'hold' && msg.k !== 'release') cache[msg.k] = msg; if (win && !win.isDestroyed()) win.webContents.send('overlay:msg', msg); }
  function setInteractive(on) {
    if (!win || win.isDestroyed()) return;
    win.setIgnoreMouseEvents(!on, { forward: false });
  }
  function displayArea() {
    const rect = fg && fg.rect;
    try {
      if (rect && !demo) { const d = screen.screenToDipRect(null, { x: rect.l, y: rect.t, width: rect.r - rect.l, height: rect.b - rect.t }); return screen.getDisplayMatching(d).bounds; }
      const m = getMain(); if (m && !m.isDestroyed()) return screen.getDisplayMatching(m.getBounds()).bounds;
    } catch {}
    return screen.getPrimaryDisplay().bounds;
  }
  const gameKey = () => (fg && fg.name) || '';
  const anchorNow = () => (cfg.perGame && cfg.perGame[gameKey()]) || cfg.corner || 'tc';
  function reposition(immediate) {
    if (!win || win.isDestroyed()) return;
    if (dragBase) return;
    if (size.w < 2 || size.h < 2) { if (win.isVisible()) win.hide(); return; }
    const anchor = anchorNow();
    if (anchor !== anchorSent) { anchorSent = anchor; toWin({ k: 'anchor', a: anchor }); }
    const b = place(anchor, size, displayArea());
    clearTimeout(shrinkTimer);
    const cur = win.getBounds(), grows = b.width >= cur.width && b.height >= cur.height;
    const target = win;
    const apply = () => { if (win === target && !target.isDestroyed()) target.setBounds(b, false); };
    if (Object.keys(b).every((k) => b[k] === cur[k]) && win.isVisible()) return;
    if (immediate || grows || !win.isVisible()) apply(); else shrinkTimer = setTimeout(apply, SHRINK_DELAY);
    if (!win.isVisible()) win.showInactive();
  }
  function ensureWindow() {
    clearTimeout(idleTimer); idleTimer = null;
    if (win && !win.isDestroyed()) return;
    win = new BrowserWindow({
      width: 10, height: 10, x: -100, y: -100, show: false, frame: false, transparent: true, resizable: false, movable: false, skipTaskbar: true,
      focusable: false, hasShadow: false, alwaysOnTop: true, fullscreenable: false, backgroundColor: '#00000000',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: true, spellcheck: false },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setIgnoreMouseEvents(true, { forward: false });
    win.loadFile(path.join(__dirname, 'index.html'));
    win.webContents.on('did-finish-load', () => {
      toWin({ k: 'cfg', cfg: publicCfg() }); toWin({ k: 'anchor', a: anchorNow() });
      for (const m of Object.values(cache)) if (m.k !== 'cfg' && m.k !== 'anchor') win.webContents.send('overlay:msg', m);
    });
    win.on('closed', () => { win = null; size = { w: 0, h: 0 }; });
  }
  function destroyWindow() { clearTimeout(idleTimer); clearTimeout(shrinkTimer); idleTimer = null; dragBase = null; anchorSent = ''; hold.cancel(); if (win && !win.isDestroyed()) win.destroy(); win = null; size = { w: 0, h: 0 }; }
  const publicCfg = () => ({ musicRest: cfg.musicRest, opacity: cfg.opacity, reduceMotion: !!(cfg.reduceMotion || cfg.appReduceMotion || gameMode), hintsLeft: cfg.hintsLeft, demo, gameMode });

  // ---- decisão: mostrar ou não ----
  function register(on) {
    const want = on && validKey(cfg.key) ? cfg.key : '';
    if (registered === want) return;
    if (registered) { try { globalShortcut.unregister(registered); } catch {} registered = ''; }
    if (want) { try { if (globalShortcut.register(want, onKey)) registered = want; } catch {} }
  }
  function applyPriority(on) {
    const m = getMain();
    if (!on && !priorityPid) return;
    const currentPid = m && !m.isDestroyed() ? m.webContents.getOSProcessId() : 0;
    const pid = on ? currentPid : 0;
    if (pid === priorityPid) return;
    // Não restaurar um PID que já não pertence ao renderer (o Windows pode reutilizá-lo).
    if (priorityPid && priorityPid === currentPid) { try { setRendererPriority(priorityPid, false, priorityBefore); } catch {} }
    priorityPid = 0;
    if (pid > 0) { try { priorityBefore = setRendererPriority(pid, true); priorityPid = pid; } catch {} }
  }
  function decide() {
    const prev = active, prevGameMode = gameMode;
    const self = !!(fg && (fg.self || /^(resenha|electron)\.exe$/.test(fg.name)));
    const external = !isTest && fg && !self;
    gameMode = !!(external && cfg.gameModeEnabled && isGame(fg, { games: cfg.games }));
    active = !!(demo || (external && cfg.enabled && isGame(fg, cfg)));
    applyPriority(gameMode);
    if (prevGameMode !== gameMode) { emit({ type: 'game-mode', active: gameMode }); toWin({ k: 'cfg', cfg: publicCfg() }); }
    // Fora do jogo a tecla volta ao programa em primeiro plano.
    register(active);
    if (active) { ensureWindow(); reposition(); }
    else if (prev && !idleTimer) {
      hold.cancel(); clearTimeout(shrinkTimer);
      if (win && !win.isDestroyed()) win.hide();
      idleTimer = setTimeout(destroyWindow, IDLE_DESTROY_MS);
    }
    if (prev !== active) emit({ type: 'active', active, game: gameKey() });
  }
  function applyEnabled() {
    if (wantsHelper()) ensureHelper(); else stopHelper();
    decide();
    if (!cfg.enabled && !demo) destroyWindow();
  }
  function displayChanged() { if (helperReady) write('fg'); if (active) reposition(true); }
  const displayEvents = ['display-added', 'display-removed', 'display-metrics-changed'];
  for (const event of displayEvents) screen.on(event, displayChanged);

  // ---- IPC ---- (cada canal só aceita quem deve: a janela do app ou a própria ilha)
  const fromMain = (e) => { const m = getMain(); return !!m && !m.isDestroyed() && e.sender === m.webContents; };
  const fromIsland = (e) => !!win && !win.isDestroyed() && e.sender === win.webContents;
  ipcMain.handle('overlay:config', (e, next) => {
    const wasKey = cfg.key;
    if (!fromMain(e)) return { supported: false };
    cfg = { ...cfg, ...(next || {}) };
    cfg.gameModeEnabled = cfg.gameModeEnabled !== false;
    cfg.games = (Array.isArray(cfg.games) ? cfg.games : []).map((g) => String(g).toLowerCase()).slice(0, 200);
    if (!validKey(cfg.key)) cfg.key = wasKey;
    if (!enabledPlatform) return { supported: false };
    if (wasKey !== cfg.key) hold.cancel();
    applyEnabled();
    toWin({ k: 'cfg', cfg: publicCfg() });
    return { supported: true, helper: helperReady, gameMode };
  });
  ipcMain.handle('overlay:state', (e) => !fromMain(e) ? {} : ({ supported: enabledPlatform, helper: helperReady, active, game: gameKey(), registered: !!registered, gameMode }));
  ipcMain.handle('overlay:procs', (e) => new Promise((res) => {
    if (!fromMain(e)) return res([]);
    ensureHelper();
    ask('procs', (l) => { if (!wantsHelper()) stopHelper(); res(l ? l.slice(6).split('\u0002').filter(Boolean).map((r) => { const [name, exe, title] = r.split('\u0001'); return { name, exe, title }; })
      .filter((r) => !/^(resenha|electron)\.exe$/i.test(r.name)) : []); });
  }));
  ipcMain.handle('overlay:demo', (e, on) => {
    if (!fromMain(e)) return false;
    clearTimeout(demoTimer);
    demo = !!on;
    hold.cancel();
    if (demo) demoTimer = setTimeout(() => { demo = false; hold.cancel(); applyEnabled(); emit({ type: 'demo-end' }); }, 5 * 60 * 1000);
    applyEnabled();
    toWin({ k: 'cfg', cfg: publicCfg() });
    return true;
  });
  ipcMain.on('overlay:push', (e, msg) => { if (fromMain(e) && msg && typeof msg.k === 'string') toWin(msg); });
  ipcMain.on('overlay:size', (e, s) => {
    if (!s || !fromIsland(e)) return; size = { w: Math.ceil(Math.max(0, Math.min(+s.w || 0, 600))), h: Math.ceil(Math.max(0, Math.min(+s.h || 0, 800))) };
    if (win && !win.isDestroyed() && (active || demo) && !dragBase) reposition(); // durante o arrasto quem manda é o mouse
  });
  ipcMain.on('overlay:action', (e, a) => { if (!fromIsland(e) || (demo && (!a || a.k !== 'event'))) return; const m = getMain(); if (m && !m.isDestroyed()) m.webContents.send('overlay:action', a); });
  ipcMain.on('overlay:drag', (e, d) => {
    if (!win || win.isDestroyed() || !d || !fromIsland(e)) return;
    const area = displayArea();
    if (d.phase === 'start' && hold.holding) { dragBase = { bounds: win.getBounds(), cursor: screen.getCursorScreenPoint() }; return; }
    if (!dragBase) return;
    if (d.phase === 'cancel') { dragBase = null; reposition(true); return; }
    if (d.phase === 'move') {
      const cursor = screen.getCursorScreenPoint(), start = dragBase;
      win.setPosition(start.bounds.x + cursor.x - start.cursor.x, start.bounds.y + cursor.y - start.cursor.y, false); return;
    }
    if (d.phase === 'end') {
      const b = win.getBounds(), a = snap({ x: b.x + b.width / 2, y: b.y + (b.y > area.y + area.height / 2 ? b.height : 0) }, { x: area.x, y: area.y, width: area.width, height: area.height });
      dragBase = null;
      const key = gameKey();
      if (key && !demo) cfg.perGame = { ...cfg.perGame, [key]: a }; else cfg.corner = a;
      toWin({ k: 'anchor', a }); reposition(true);
      emit({ type: 'moved', game: demo ? '' : key, corner: a });
    }
  });

  return { hotkey: () => cfg.enabled ? cfg.key : '', syncHotkey: () => { registered = ''; register(active); }, dispose: () => {
    cfg.enabled = false; cfg.gameModeEnabled = false; demo = false;
    stopHelper(); applyPriority(false); register(false); [demoTimer, toggleTimer, holdTimer].forEach(clearTimeout); destroyWindow();
    for (const event of displayEvents) screen.removeListener(event, displayChanged);
  }, isActive: () => active };
}

// Usa o mesmo leitor da ilha, em outro processo: esperar a ilha soltar não pode atrasar o corte do microfone.
function createTalkKey(send, { platform = process.platform, startHelper = startWindowsHelper, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let helper, vk, ready = false, pressed = false, open = false, timer, deadline;
  function finish(reason = 'ptt-cancel') {
    pressed = false; clearTimer(timer); clearTimer(deadline);
    if (open) { open = false; send(reason); }
  }
  function stop() {
    const old = helper; helper = null; ready = false; finish();
    try { old?.stdin.end(); old?.kill(); } catch {}
  }
  function ask() {
    if (!helper || !ready || !pressed) return;
    deadline = setTimer(stop, 300); // Sem resposta, feche o microfone antes de tentar retomar.
    helper.stdin.write(`key ${vk}\n`);
  }
  function start() {
    try { helper = startHelper(); } catch { return; }
    const proc = helper;
    const gone = () => { if (helper === proc) stop(); };
    proc.on('exit', gone); proc.on('error', gone); proc.stdin.on('error', gone);
    proc.stdout.setEncoding('utf8');
    let buffer = '';
    proc.stdout.on('data', (chunk) => {
      if (helper !== proc) return;
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const answer = buffer.slice(0, idx).trim(); buffer = buffer.slice(idx + 1);
        if (answer === 'pong') { ready = true; ask(); continue; }
        if (!pressed) continue;
        clearTimer(deadline);
        if (answer !== 'down') { finish(answer === 'up' ? 'ptt-up' : 'ptt-cancel'); continue; }
        if (!open) { open = true; send('ptt-down'); }
        timer = setTimer(ask, 25);
      }
    });
    proc.stdin.write('ping\n');
  }
  return {
    setKey(key) {
      if (platform !== 'win32') return;
      const next = vkFor(key);
      if (next !== vk) { stop(); vk = next; }
      if (vk != null && !helper) start();
    },
    press() {
      if (vk == null || pressed) return;
      if (!helper) start();
      if (ready) { pressed = true; ask(); }
    },
    cancel() { if (pressed) { stop(); if (vk != null) start(); } },
    dispose: stop,
  };
}
module.exports = { createOverlay, createTalkKey };
