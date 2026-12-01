const assert = require('node:assert/strict');
const { protocolCode, registerInvite } = require('../server/invite');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

(async () => {
  const { inviteCode, shareInvite } = await import('../app/invite.mjs');
  const code = 'K7P4-QX9M';
  const link = 'https://resenhaapp.pages.dev/entrar#' + code;
  assert.equal(shareInvite('k7p4qx9m'), link);
  assert.equal(inviteCode(link), code);
  assert.equal(inviteCode('https://fgsecfem-dotcom.github.io/resenhagorilandia/#k7p4-qx9m'), code);
  assert.equal(inviteCode(' k7p4qx9m '), code);
  assert.equal(protocolCode('resenha://entrar/k7p4-qx9m'), code);
  for (const url of [null, 'resenha://entrar/K7P4-QX9M\n', 'resenha://entrar/K7P4-QX9M/extra',
    'resenha://executar/K7P4-QX9M', 'resenha://user@entrar/K7P4-QX9M', 'resenha://entrar/K7P4-QX9M?x=1',
    'resenha://entrar/K7P4-QX9M#x', 'resenha://entrar/K7P4%2dQX9M', 'resenha://entrar/--profile',
    'resenha://entrar/K7P4-QX9M" --inspect']) assert.equal(protocolCode(url), '', String(url));

  const calls = [];
  const app = { isPackaged: true, setAsDefaultProtocolClient: (...args) => calls.push(args) };
  registerInvite(app, 'win32', 'C:\\Instalado\\Resenha.exe');
  registerInvite(app, 'win32', 'C:\\Temp\\Resenha.exe', 'C:\\Downloads\\Resenha.exe');
  registerInvite({ ...app, isPackaged: false }, 'win32', 'C:\\electron.exe');
  assert.deepEqual(calls, [['resenha', 'C:\\Instalado\\Resenha.exe'], ['resenha', 'C:\\Downloads\\Resenha.exe']]);

  const script = readFileSync(require.resolve('../site/entrar.js'), 'utf8');
  for (const hash of ['#' + code, '#abc?payload']) {
    const nodes = new Map(['codigo', 'abrir', 'estado', 'alternativas', 'web'].map(id => [id, { hidden: true }]));
    nodes.get('web').href = 'https://fgsecfem-dotcom.github.io/resenhagorilandia/';
    let timeout;
    const location = { hash };
    vm.runInNewContext(script, { location, document: { getElementById: id => nodes.get(id) }, setTimeout(fn, ms) { assert.equal(ms, 1500); timeout = fn; } });
    if (hash === '#' + code) {
      assert.equal(location.href, 'resenha://entrar/' + code);
      assert.equal(nodes.get('codigo').textContent, code);
      assert.equal(nodes.get('alternativas').hidden, true);
      timeout();
      assert.equal(nodes.get('alternativas').hidden, false);
      assert.equal(new URL(nodes.get('web').href).hash, hash);
    } else {
      assert.equal(location.href, undefined);
      assert.equal(nodes.get('alternativas').hidden, false);
    }
  }
  console.log('PASS: link novo e legado, protocolo estrito, alvos do registro e alternativas do site');
})().catch(error => { console.error(error); process.exitCode = 1; });
