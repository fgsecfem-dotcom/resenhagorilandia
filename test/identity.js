// Desvínculo: identidade do app (AppUserModelID), migração 2.5 → 3.0 e Workers de descoberta/desempenho.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { APP_ID, LEGACY_APP_ID, NOTIFY_KEY, appUserModelId, linkUpdate, migrateNotifications } = require('../server/identity');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const pkg = JSON.parse(read('package.json'));

(async () => {
  // identidade
  assert.equal(APP_ID, 'br.com.resenha.app');
  assert.equal(LEGACY_APP_ID, 'com.lucas.resenha');
  assert.equal(pkg.build.appId, APP_ID, 'electron-builder usa o mesmo id');
  assert.equal(pkg.author, 'Resenha');
  assert.equal(pkg.build.productName, 'Resenha', 'a pasta de dados (userData) vem do productName e não pode mudar');
  assert.equal(pkg.productName, 'Resenha');
  assert.equal(appUserModelId(true), APP_ID);
  assert.equal(appUserModelId(false), APP_ID + '.dev');
  assert.match(read('main.js'), /appUserModelId\(app\.isPackaged\)/);
  assert.ok(!read('main.js').includes('com.lucas'), 'main.js não cita o id antigo');
  for (const f of ['configure-mac-helpers.py', 'prepare-mac-apps.py', 'verify-mac-apps.py']) {
    const s = read('tools/release/mac/' + f);
    assert.match(s, /br\.com\.resenha\.app/, f); assert.ok(!s.includes('com.lucas'), f);
  }

  // atalhos: o da 2.5 (sem id, ou com o antigo) é atualizado; o que já está certo, não; atalho de outro app, nunca
  const exe = 'C:\\Users\\x\\AppData\\Local\\Programs\\Resenha\\Resenha.exe', icon = 'C:\\i.ico';
  assert.deepEqual(linkUpdate({ target: exe, icon, appUserModelId: '' }, exe, icon), { appUserModelId: APP_ID });
  assert.deepEqual(linkUpdate({ target: exe.toUpperCase(), icon: 'old.ico', appUserModelId: LEGACY_APP_ID }, exe.toUpperCase(), icon), { icon, iconIndex: 0, appUserModelId: APP_ID });
  assert.equal(linkUpdate({ target: exe, icon, appUserModelId: APP_ID }, exe, icon), null);
  assert.equal(linkUpdate({ target: 'C:\\outro.exe', icon, appUserModelId: '' }, exe, icon), null);

  // avisos do Windows: copia "desligado", apaga a chave antiga, não pisa no que já existe
  const run = (store) => async (args) => {
    const [op, key, , name] = args; const k = key.slice(NOTIFY_KEY.length), has = store.has(k);
    if (op === 'query') return name ? (has ? { code: 0, out: `\n    Enabled    REG_DWORD    0x${store.get(k).toString(16)}\n` } : { code: 1, out: '' }) : { code: has ? 0 : 1, out: '' };
    if (op === 'add') { store.set(k, Number(args[args.indexOf('/d') + 1])); return { code: 0, out: '' }; }
    if (op === 'delete') { store.delete(k); return { code: has ? 0 : 1, out: '' }; }
  };
  let store = new Map([[LEGACY_APP_ID, 0]]);
  assert.deepEqual(await migrateNotifications(run(store)), { migrated: true, removed: true });
  assert.deepEqual([...store], [[APP_ID, 0]], 'quem desligou os avisos continua sem avisos');
  store = new Map([[LEGACY_APP_ID, 1]]);
  assert.deepEqual(await migrateNotifications(run(store)), { migrated: false, removed: true });
  assert.equal(store.size, 0);
  store = new Map([[LEGACY_APP_ID, 0], [APP_ID, 1]]);
  await migrateNotifications(run(store)); assert.equal(store.get(APP_ID), 1, 'preferência já escolhida na 3.0 vence');
  store = new Map();
  assert.deepEqual(await migrateNotifications(run(store)), { migrated: false, removed: false }, 'instalação nova: nada a fazer');

  // descoberta: Worker novo (conta do Felipe) primeiro, antigo e MQTT de reserva (transição)
  const NEW = 'wss://resenha-signal.resenhagorilandia.workers.dev/ws', OLD = 'wss://resenha-signal.resenha-signal.workers.dev/ws';
  const tunnel = read('tunnel-main.js'), pwa = read('pwa/pwa.js'), client = read('app/client.js');
  const tb = tunnel.match(/const BROKERS = \[([\s\S]*?)\];/)[1];
  assert.ok(tunnel.includes(`SIGNAL_URL = '${NEW}'`) && tunnel.includes(`LEGACY_SIGNAL_URL = '${OLD}'`));
  assert.match(tb.replace(/\s+/g, ''), /^SIGNAL_URL,LEGACY_SIGNAL_URL,'wss:\/\/broker\.hivemq/);
  assert.ok(pwa.includes(`SIGNAL_URL = '${NEW}'`) && pwa.includes(`LEGACY_SIGNAL_URL = '${OLD}'`));
  assert.match(pwa, /BROKERS = \[\.\.\.RELAYS, 'wss:\/\/broker\.hivemq/);
  assert.match(pwa, /RELAYS\.includes\(url\)\) return relay\(url\)/);
  assert.match(tunnel, /RELAYS\.includes\(url\)\) \{/);
  assert.ok(client.includes("PERF_URL = 'https://resenha-signal.resenhagorilandia.workers.dev/perf'"), 'desempenho só no Worker do Felipe');
  assert.ok(!client.includes('resenha-signal.resenha-signal'), 'o app não manda desempenho ao Worker antigo');
  const toml = read('signal-worker/wrangler.toml');
  assert.match(toml, /^account_id = "5fb50b9259dda38676ab583e823f1458"/m);
  assert.match(toml, /^name = "resenha-signal"/m);
  assert.ok(!toml.includes('e5947d62'), 'o banco D1 antigo era de outra conta');
  console.log('PASS: identidade br.com.resenha.app, migração 2.5→3.0 e Workers (novo + antigo na transição)');
})().catch((e) => { console.error(e); process.exit(1); });
