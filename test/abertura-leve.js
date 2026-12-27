// A abertura do app não pode carregar o que só a sala usa (TURN, certificado local, QR e broker de reserva),
// nem consultar o Registro do Windows de forma síncrona quando a janela arredondada já descarta o acrílico.
const assert = require('assert'), fs = require('fs'), path = require('path'), Module = require('module');
const root = path.join(__dirname, '..'), main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const HEAVY = ['node-turn', 'node-forge', 'qrcode', 'mqtt'];

// Carrega tudo o que o topo do main.js carrega (com um electron de mentira) e olha o que veio junto.
const load = Module._load, fake = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : fake), apply: () => fake, construct: () => fake });
Module._load = function (id, ...rest) { return id === 'electron' ? fake : load.call(this, id, ...rest); };
const top = [...main.matchAll(/^const .*?require\('([^']+)'\)/gm)].map((m) => m[1]);
assert(top.length > 15 && top.includes('./tunnel-main') && top.includes('./server'), 'a leitura dos requires do main.js quebrou');
for (const id of top) require(id.startsWith('.') ? path.join(root, id) : id);
Module._load = load;
const loaded = Object.keys(require.cache).map((f) => f.replace(/\\/g, '/'));
for (const pkg of HEAVY) assert(!loaded.some((f) => f.includes('/node_modules/' + pkg + '/')), pkg + ' voltou para a abertura do app');
// E continuam disponíveis quando a sala abre.
for (const pkg of HEAVY) assert(require(pkg), pkg);
assert.equal(typeof require('../mobile-tls').mobileTLS, 'function');

// Executa o applyMaterial de verdade, contando as consultas ao Registro.
const source = main.match(/function applyMaterial\(on\) \{[\s\S]*?\n\}/)[0], handler = main.match(/ipcMain\.handle\('window:material'.*/)[0];
function material(ROUNDED_WIN) {
  let reads = 0, call; const win = { isDestroyed: () => false, setBackgroundColor() {}, setBackgroundMaterial() {} };
  new Function('win', 'ROUNDED_WIN', 'ACRYLIC_OK', 'windowsTransparencyOn', 'ipcMain', `let acrylicOn = false, lastWindowColor = '#101116';\n${source}\n${handler}`)(win, ROUNDED_WIN, true, () => { reads++; return true; }, { handle: (_, fn) => { call = fn; } });
  return { result: call({}, true), reads };
}
assert.deepEqual(material(true), { result: { supported: false, on: false }, reads: 0 });
assert.deepEqual(material(false), { result: { supported: true, on: true }, reads: 1 });

// Canto da janela: no Windows 11 a janela é opaca e o sistema arredonda; no 10 é transparente e o CSS recorta.
const rounded = main.match(/const ROUNDED_WIN = ([^;]+);/)[1];
const round = (platform, build, args = [], compat = false) => new Function('process', 'WIN_BUILD', 'compatibility', `return ${rounded}`)({ platform, argv: args }, build, compat);
assert.equal(round('win32', 26200), false, 'janela transparente no Windows 11 perde o canto do sistema');
assert.equal(round('win32', 22000), false);
assert.equal(round('win32', 19045), true);
assert.equal(round('win32', 19045, ['--square-window']), false);
assert.equal(round('win32', 19045, [], true), false);
assert.equal(round('darwin', 0), false);
assert.match(fs.readFileSync(path.join(root, 'app', 'system.css'), 'utf8'), /\.win-round body \{ contain:style; clip-path:/, 'sem o contain o fundo do body pinta os cantos');
console.log('abertura leve ok');
