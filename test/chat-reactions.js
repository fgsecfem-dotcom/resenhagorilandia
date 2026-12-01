const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const WebSocket = require('ws');
const { createServer } = require('../server');

const port = Number(process.env.RESENHA_REACTION_TEST_PORT) || 9534;
const dataDir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'resenha-reacoes-'));
const connect = async (name, n) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`), inbox = [];
  ws.on('message', data => inbox.push(JSON.parse(data)));
  await new Promise((yes, no) => { ws.once('open', yes); ws.once('error', no); });
  const send = (packet) => ws.send(JSON.stringify(packet));
  const take = async (type, predicate = () => true) => {
    for (let i = 0; i < 200; i++) {
      const at = inbox.findIndex(m => m.t === type && predicate(m));
      if (at >= 0) return inbox.splice(at, 1)[0];
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail(`${name} não recebeu ${type}`);
  };
  send({ t: 'hello', name, identitySecret: String(n).repeat(64) });
  const welcome = await take('welcome');
  return { ws, send, take, inbox, welcome, id: welcome.id };
};

(async () => {
  const open = () => createServer({ port, code: 'RQ6T9534', dataDir, log() {} });
  let room = open();
  try {
    await room.listen();
    const [a, b, c] = await Promise.all([connect('Júlia', 1), connect('Bia', 2), connect('Caio', 3)]);
    assert.ok(a.welcome.features.includes('chat-reactions'), 'welcome anuncia reações');
    const channelId = a.welcome.channels.find(c => c.type === 'text').id;
    a.send({ t: 'chat', text: 'Mensagem que fica no histórico', channelId });
    const { msg } = await b.take('chat');
    const react = (peer, emoji, active, extra = {}) => peer.send({ t: 'reaction', id: msg.id, emoji, active, ...extra });
    react(b, '👍', true, { userId: a.id, name: 'não confiar' });
    const fromB = [{ emoji: '👍', userId: b.id, name: 'Bia' }];
    const first = await a.take('reaction');
    assert.deepEqual(first, { t: 'reaction', id: msg.id, channelId, reactions: fromB, added: fromB[0] });
    await b.take('reaction'); await c.take('reaction');
    react(b, '👍', true); // reenvio não alterna nem duplica
    react(b, '<img>', true);
    react(b, '❤️', 'sim');
    react(c, '👍', true);
    const second = await a.take('reaction');
    assert.deepEqual(second.reactions.map(r => r.name), ['Bia', 'Caio']);
    react(b, '👍', false);
    const third = await a.take('reaction');
    assert.equal(third.added, undefined);
    assert.deepEqual(third.reactions.map(r => r.name), ['Caio']);
    assert.deepEqual(room.snapshot().history[channelId][0].reactions, third.reactions);
    const late = await connect('Duda', 4);
    assert.deepEqual(late.welcome.history[channelId][0].reactions, third.reactions);

    a.send({ t: 'dm', to: b.id, text: 'Segredo da dupla' });
    const { msg: dm } = await b.take('dm');
    const dmReact = (peer, emoji) => peer.send({ t: 'reaction', dm: true, id: dm.id, emoji, active: true });
    dmReact(c, '😢'); // terceiro não pode consultar nem reagir, mesmo com o id
    c.send({ t: 'dm-reactions', ids: [dm.id] });
    dmReact(b, '🔥');
    const privateEvent = await a.take('reaction', m => m.dm === true);
    assert.deepEqual(privateEvent.reactions.map(r => r.emoji), ['🔥']);
    assert.equal(privateEvent.peer, b.id);
    assert.equal((await b.take('reaction', m => m.dm === true)).peer, a.id);
    c.send({ t: 'ping', ts: 1 }); await c.take('pong');
    assert.ok(!c.inbox.some(m => m.dm === true || m.t === 'dm'), 'DM não é transmitida a terceiros');
    assert.ok(!JSON.stringify(room.snapshot()).includes(dm.id), 'DM não entra no snapshot público');
    await room.close();
    assert.ok(!fs.readFileSync(path.join(dataDir, 'dm-reactions.json'), 'utf8').includes('Segredo da dupla'));
    room = open(); await room.listen();
    const again = await connect('Bia', 2);
    assert.deepEqual(again.welcome.history[channelId][0].reactions, third.reactions);
    again.send({ t: 'dm-reactions', ids: [dm.id] });
    const restored = await again.take('reaction', m => m.dm === true);
    assert.equal(restored.peer, a.id);
    assert.deepEqual(restored.reactions, privateEvent.reactions);
    assert.equal(restored.added, undefined, 'histórico não notifica de novo');
    console.log('PASS: protocolo de reações, contagem idempotente, histórico/snapshot, DMs privadas e reinício');
  } finally {
    await room.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
