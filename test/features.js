const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const WebSocket = require('ws');
const { createServer } = require('../server');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, label) {
  for (let i = 0; i < 100; i++) { const result = fn(); if (result) return result; await sleep(20); }
  throw new Error('Timeout: ' + label);
}
(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'resenha-features-'));
  const server = createServer({ port: 17892, dataDir, log: () => {} });
  const peers = [];
  try {
    await server.listen();
    async function peer(name) {
      const ws = new WebSocket('ws://127.0.0.1:17892'); ws.messages = []; peers.push(ws);
      ws.on('message', raw => ws.messages.push(JSON.parse(raw)));
      ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name })));
      const welcome = await until(() => ws.messages.find(m => m.t === 'welcome'), 'welcome');
      ws.id = welcome.id; ws.welcome = welcome; ws.sendJSON = m => ws.send(JSON.stringify(m)); return ws;
    }
    const a = await peer('Ana'), b = await peer('Beto'), c = await peer('Caio');
    assert.ok(a.welcome.features.includes('dm-ack'));
    a.sendJSON({ t: 'dm', requestId: 'dm-1', to: b.id, text: 'Só nós dois' });
    await until(() => b.messages.find(m => m.t === 'dm'), 'DM');
    assert.equal(a.messages.filter(m => m.t === 'dm').length, 1);
    assert.equal(c.messages.filter(m => m.t === 'dm').length, 0);
    assert.equal(b.messages.find(m => m.t === 'dm').msg.from, a.id);
    assert.equal((await until(()=>a.messages.find(m=>m.t==='command-result' && m.requestId==='dm-1'),'dm acknowledgement')).ok,true);
    a.sendJSON({t:'dm',requestId:'missing-dm',to:'offline',text:'cannot deliver'});
    assert.equal((await until(()=>a.messages.find(m=>m.requestId==='missing-dm'),'offline error')).ok,false);
    a.sendJSON({ t: 'signal', to: b.id, data: { watch: true, streamId: 'screen-1' } });
    const signal = await until(() => b.messages.find(m => m.t === 'signal'), 'subscription signal');
    assert.equal(signal.data.watch, true);
    for (const ws of [a, b]) ws.sendJSON({ t: 'state', voiceChannel: 'lobby' });
    // Resenha 2.5 ainda manda comandos do DJ: o servidor responde sem mudar nada e sem cair.
    assert.ok(!a.welcome.features.includes('dj-ack'), 'a 3.0 não anuncia mais o DJ');
    assert.ok(!('dj' in a.welcome) && !('djAvailable' in a.welcome), 'o welcome não carrega estado de DJ');
    assert.ok(!a.welcome.users.some(u => u.bot || u.id === 'dj-resenha'));
    const before = a.messages.length;
    a.sendJSON({ t: 'dj-summon', textChannel: 'geral', requestId: 'legacy-summon' });
    const refused = await until(() => a.messages.find(m => m.requestId === 'legacy-summon'), 'legacy DJ command answered');
    assert.equal(refused.t, 'command-result'); assert.equal(refused.ok, false);
    for (const t of ['dj-add', 'dj-skip', 'dj-kick', 'dj-remove', 'dj-retry', 'dj-pause', 'dj-vote-skip', 'dj-vote-kick', 'dj-ended']) a.sendJSON({ t, input: 'x', id: 'x' });
    a.sendJSON({ t: 'dj-add', input: 'sem-requestid' });
    await until(() => a.messages.slice(before).find(m => m.t === 'error' && /DJ/.test(m.msg)), 'legacy DJ without requestId answered');
    await sleep(100);
    assert.ok(!a.messages.some(m => m.t === 'dj' || m.t === 'dj-busy'), 'nenhuma mensagem de DJ sai do servidor');
    assert.ok(![a, b, c].some(ws => ws.messages.some(m => m.t === 'user-join' && m.user.id === 'dj-resenha')), 'o bot DJ nunca aparece');
    a.sendJSON({ t: 'chat', text: 'ainda funciona', channelId: 'geral' });
    await until(() => b.messages.find(m => m.t === 'chat' && m.msg.text === 'ainda funciona'), 'chat continua depois dos comandos de DJ');
    const html = await (await fetch('http://127.0.0.1:17892/')).text();
    assert.match(html, /<base href="\/app\/">/);
    assert.match(html, /styles-stitch.css/);
    const clientAsset = await fetch('http://127.0.0.1:17892/app/client.js');
    assert.equal(clientAsset.status, 200);
    assert.equal(clientAsset.headers.get('cache-control'), 'no-cache', 'refresh web client after a host update');
    assert.equal((await fetch('http://127.0.0.1:17892/app/vendor/ns/rnnoise.wasm')).headers.get('content-type'), 'application/wasm');
    console.log('PASS: private routing, subscriptions, comandos de DJ da 2.5 ignorados com segurança, web assets');
  } finally {
    try { for (const ws of peers) ws.terminate(); await server.close(); }
    finally { fs.rmSync(dataDir, {recursive:true,force:true,maxRetries:10}); }
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
