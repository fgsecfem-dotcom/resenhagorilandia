// O foco do Windows é simulado; as decisões, os IPCs e a prioridade são do controlador real.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createOverlay } = require('../overlay/main');
let child;
const commands = [];
let started = 0;
const startHelper = () => {
  started++;
  child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stdout.setEncoding = () => {};
  child.stdin = new EventEmitter(); child.stdin.write = (s) => commands.push(s.trim()); child.stdin.end = () => {}; child.kill = () => { child.killed = true; };
  return child;
};
const notify = (line) => child.stdout.emit('data', line + '\n');
const sent = [], priorities = [], windows = [];
const sender = { send: (...args) => sent.push(args), getOSProcessId: () => 1234 };
const screen = new EventEmitter();
const main = { isDestroyed: () => false, webContents: sender };
const config = {}, events = {};
class Island extends EventEmitter {
  constructor(options) { super(); windows.push(this); this.options = options; this.webContents = new EventEmitter(); this.webContents.send = (...a) => this.last = a; }
  isDestroyed() { return false; } isVisible() { return false; }
  setAlwaysOnTop() {} setIgnoreMouseEvents() {} loadFile() {} hide() {}
  destroy() { this.emit('closed'); }
}
const ctl = createOverlay({ platform: 'win32', startHelper, setRendererPriority: (pid, on) => priorities.push([pid, on]), screen,
  BrowserWindow: Island, globalShortcut: { register: () => true, unregister() {} },
  ipcMain: { handle: (k, f) => config[k] = f, on: (k, f) => events[k] = f }, getMain: () => main });
const call = (channel, ...args) => config['overlay:' + channel]({ sender }, ...args);
const focused = (exe, fs = 0, pid = 6500) => notify(`fg|${pid}|${fs}|-1250|0|0|1000|C:\\Testes\\${exe}|Título`);
const game = () => call('state').gameMode;
try {
  call('config', { enabled: false }); assert.equal(started, 0, 'padrão: modo jogo e ilha desligados não abrem o leitor Win32');
  call('config', { gameModeEnabled: false }); assert.equal(started, 0); assert.equal(call('state').gameMode, false);
  call('config', { gameModeEnabled: true }); assert.equal(started, 1, 'ligar o modo jogo abre o leitor'); notify('pong');
  focused('cs2.exe'); assert.equal(game(), true, 'entra sem a ilha, com a opção ligada');
  assert.deepEqual(priorities, [[1234, true]]);
  assert.equal(windows.length, 0, 'modo jogo não cria janela');
  focused('cs2.exe', 1); assert.equal(priorities.length, 1, 'nova geometria não reaplica prioridade');
  focused('VALORANT-Win64-Shipping.exe'); assert.equal(priorities.length, 1, 'alternar entre jogos não sai do modo');
  focused('notepad.exe'); assert.equal(game(), false, 'Alt+Tab sai do modo');
  assert.deepEqual(priorities.at(-1), [1234, false]);
  call('config', { gameModeEnabled: false }); focused('cs2.exe'); assert.equal(game(), false, 'respeita a opção desligada');
  assert.equal(child.killed, true, 'sem modo jogo nem ilha o leitor é encerrado');
  call('config', { gameModeEnabled: true }); notify('pong'); assert.equal(commands.at(-1), 'fg', 'lê o foco atual ao ligar');
  focused('cs2.exe'); assert.equal(game(), true, 'religar com jogo em foco entra sem esperar outro foco');
  focused('cs2.exe', 0, process.pid); assert.equal(game(), false, 'nunca considera a própria janela um jogo');
  call('config', { mode: 'sempre', fullscreen: true }); focused('slides.exe', 1); assert.equal(game(), false, 'opções cosméticas não transformam apresentação em jogo');
  call('config', { games: ['slides.exe'] }); assert.equal(game(), true, 'lista manual também vale para o modo jogo');
  call('config', { mode: 'jogos', fullscreen: false, games: [], enabled: true, perGame: { 'cs2.exe': 'bl' } });
  focused('cs2.exe'); const island = windows.at(-1); assert(island);
  assert.equal(island.options.webPreferences.backgroundThrottling, true, 'ilha escondida pode ser pausada pelo Chromium');
  call('config', { appReduceMotion: true }); assert.equal(island.last[1].cfg.reduceMotion, true);
  call('config', { gameModeEnabled: false }); assert.equal(island.last[1].cfg.reduceMotion, true, 'sair do modo não liga animações reduzidas');
  call('config', { appReduceMotion: false, reduceMotion: true }); assert.equal(island.last[1].cfg.reduceMotion, true, 'preferência própria também vale');
  call('config', { reduceMotion: false }); assert.equal(island.last[1].cfg.reduceMotion, false, 'sem preferência mantém a animação fora do modo');
  assert.equal(island.last[1].cfg.gameMode, false);
  focused('cs2.exe'); call('config', { gameModeEnabled: true });
  child.emit('exit'); assert.equal(game(), false, 'falha no detector restaura o app');
  assert(sent.some(([channel, msg]) => channel === 'overlay:event' && msg.type === 'game-mode' && msg.active));
  assert(sent.some(([channel, msg]) => channel === 'overlay:event' && msg.type === 'game-mode' && !msg.active));
} finally { ctl.dispose(); }
console.log('PASS: modo jogo independente da ilha, foco, prioridade, opção e reduzir animações');
