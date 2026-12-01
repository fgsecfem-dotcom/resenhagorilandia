const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { syncInstallerVersion } = require('../update-helper');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'resenha-registry-'));
const install = path.join(temp, 'Programs', 'Resenha');
const commands = [];
let status = 0;
const run = (exe, args, options) => {
  assert.equal(path.basename(exe), 'reg.exe');
  assert.equal(options.windowsHide, true);
  commands.push(args);
  return { status };
};
const sync = (target) => syncInstallerVersion(target, '3.0.1', temp, run);
try {
  // Cópia portátil no caminho convencional, mas sem desinstalador: não toca no registro.
  sync(install);
  assert.deepEqual(commands, []);
  fs.mkdirSync(path.dirname(install));
  fs.writeFileSync(path.join(path.dirname(install), 'Resenha-Desinstalar.exe'), 'desinstalador');
  // Uma cópia portátil fora do caminho oficial não muda a versão do app instalado.
  sync(path.join(temp, 'portable'));
  assert.deepEqual(commands, []);
  // Desinstalador sem registro (por exemplo, desinstalação já em andamento): não recria a entrada.
  status = 1;
  sync(install);
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Resenha';
  const query = ['query', key, '/v', 'DisplayVersion', '/reg:32'];
  assert.deepEqual(commands.splice(0), [query]);
  status = 0;
  sync(install);
  assert.deepEqual(commands, [query, ['add', key, '/v', 'DisplayVersion', '/t', 'REG_SZ', '/d', '3.0.1', '/f', '/reg:32']]);
  console.log('PASS: atualização do registro por usuário apenas para instalação reconhecida');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
