// Compila overlay/foreground.exe de forma determinística (Roslyn 4.8.0 fixado por SHA-256).
// O .exe NÃO fica no git: é gerado aqui, no build, e conferido contra overlay/foreground.sha256.
// Uso: node tools/build-island-helper.js [--out arquivo.exe] [--write-sha]
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'overlay', 'foreground.cs');
const SHA_FILE = path.join(ROOT, 'overlay', 'foreground.sha256');
const TOOLSET = { version: '4.8.0', sha256: '37333f4f1e2ce55e621355d6da651dc23d4cb5f94a8f76b9478816e87f110ad9',
  url: 'https://www.nuget.org/api/v2/package/Microsoft.Net.Compilers.Toolset/4.8.0' };
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const cache = process.env.RESENHA_BUILD_CACHE || path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'resenha-build-cache');

async function toolset() {
  const dir = path.join(cache, `roslyn-${TOOLSET.version}`), csc = path.join(dir, 'tasks', 'net472', 'csc.exe');
  if (fs.existsSync(csc) && fs.existsSync(path.join(dir, 'OK'))) return csc;
  fs.mkdirSync(dir, { recursive: true });
  const pkg = path.join(cache, `Microsoft.Net.Compilers.Toolset.${TOOLSET.version}.nupkg`);
  if (!fs.existsSync(pkg) || sha(pkg) !== TOOLSET.sha256) {
    let res; try { res = await fetch(TOOLSET.url); } catch (e) { throw new Error(`sem internet para baixar o compilador da ilha (${e.message}). Conecte e tente de novo, ou aponte RESENHA_BUILD_CACHE para uma pasta que já tenha o compilador (${cache}).`); } if (!res.ok) throw new Error(`download do compilador falhou: HTTP ${res.status}`);
    fs.writeFileSync(pkg, Buffer.from(await res.arrayBuffer()));
  }
  if (sha(pkg) !== TOOLSET.sha256) throw new Error('o pacote do compilador não confere com o SHA-256 fixado');
  const r = spawnSync(path.join(process.env.SystemRoot || 'C:\Windows', 'System32', 'tar.exe'), ['-xf', pkg, '-C', dir, 'tasks/net472'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`não consegui extrair o compilador: ${r.stderr}`);
  fs.writeFileSync(path.join(dir, 'OK'), TOOLSET.sha256);
  return csc;
}

async function build(out) {
  if (process.platform !== 'win32') throw new Error('o leitor só existe para Windows');
  const csc = await toolset();
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const r = spawnSync(csc, ['/nologo', '/deterministic', '/debug-', '/warnaserror+', '/optimize+', '/target:winexe', '/platform:anycpu',
    '/langversion:7.3', `/pathmap:${ROOT}=C:\\resenha`, `/out:${out}`, SRC], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`compilação falhou (saída ${r.status}):\n${r.stdout}${r.stderr}`);
  return sha(out);
}
module.exports = { build, toolset, SHA_FILE, SRC, TOOLSET };

if (require.main === module) (async () => {
  const a = process.argv.slice(2), i = a.indexOf('--out');
  const out = i >= 0 ? path.resolve(a[i + 1]) : path.join(ROOT, 'overlay', 'foreground.exe');
  const got = await build(out), want = fs.existsSync(SHA_FILE) ? fs.readFileSync(SHA_FILE, 'utf8').trim() : '';
  if (a.includes('--write-sha')) { fs.writeFileSync(SHA_FILE, got + '\n'); console.log('SHA-256 gravado:', got); return; }
  if (got !== want) { console.error(`SHA-256 do leitor não confere.\n  gerado:   ${got}\n  esperado: ${want}`); process.exit(1); }
  console.log(`foreground.exe ok (${fs.statSync(out).size} bytes) SHA-256 ${got}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
