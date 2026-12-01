// O leitor do Windows não vai no git: é compilado no build, de forma determinística, e o SHA-256 é conferido.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const { build, SHA_FILE } = require('../tools/build-island-helper');
const tracked = execFileSync('git', ['ls-files', 'overlay'], { cwd: path.join(__dirname, '..'), encoding: 'utf8' }).split(/\r?\n/);
assert(!tracked.includes('overlay/foreground.exe'), 'foreground.exe não pode estar versionado');
assert(tracked.includes('overlay/foreground.sha256') && tracked.includes('overlay/foreground.cs'));
const want = fs.readFileSync(SHA_FILE, 'utf8').trim();
assert(/^[0-9a-f]{64}$/.test(want), 'foreground.sha256 inválido');
if (process.platform !== 'win32') { console.log('island-helper-build: só Windows (ignorado)'); process.exit(0); }
(async () => {
  const dirs = [0, 1].map((i) => fs.mkdtempSync(path.join(os.tmpdir(), `ilha-helper-${i}-`)));
  try {
    const hashes = [];
    for (const d of dirs) hashes.push(await build(path.join(d, 'foreground.exe')));
    assert.equal(hashes[0], hashes[1], 'duas compilações em pastas diferentes precisam dar o mesmo SHA-256');
    assert.equal(hashes[0], want, `SHA-256 do leitor difere do esperado (${hashes[0]})`);
    console.log('island-helper-build ok', want);
  } finally { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
