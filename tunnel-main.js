// Túnel estilo Radmin: acha a sala pelo CÓDIGO (via brokers MQTT públicos, mensagens criptografadas com o código)
// e depois leva o TCP da sala por dentro de uma conexão WebRTC P2P (que fura NAT sozinha).
// O renderer cuida do RTCPeerConnection; aqui ficam a sinalização e as pontes TCP.
const net = require('net');
const crypto = require('crypto');
const mqtt = require('mqtt');
const {compareClaims}=require('./room-state');

// 1º: descoberta própria (Cloudflare Worker da conta do Felipe, signal-worker/); os brokers MQTT públicos ficam de reserva.
// TRANSIÇÃO: o Worker antigo (de outra conta) continua anunciado e procurado para achar salas de quem ainda está na 2.5.
// Quando todos atualizarem, apague LEGACY_SIGNAL_URL (ver RELATORIO da frente desvínculo).
const SIGNAL_URL = 'wss://resenha-signal.resenhagorilandia.workers.dev/ws';
const LEGACY_SIGNAL_URL = 'wss://resenha-signal.resenha-signal.workers.dev/ws';
const RELAYS = [SIGNAL_URL, LEGACY_SIGNAL_URL];
const BROKERS = [
  SIGNAL_URL,
  LEGACY_SIGNAL_URL,
  'wss://broker.hivemq.com:8884/mqtt',
  'mqtts://broker.emqx.io:8883',
  'wss://test.mosquitto.org:8081',
];

const norm = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const keyOf = (code) => crypto.createHash('sha256').update('resenha-key:' + norm(code)).digest();
const topicOf = (code) => 'resenha/v1/' + crypto.createHash('sha256').update('resenha-topic:' + norm(code)).digest('hex').slice(0, 32);

function seal(key, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
function open(key, buf) {
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8'));
  } catch { return null; }
}

// Conexões com os brokers ficam abertas e são reaproveitadas (trocar de papel convidado/anfitrião fica instantâneo)
const pool = new Map(); // url -> { c, subs: Map(topic -> Set(handler)) }
// Cliente do Worker com a mesma cara do cliente MQTT (connected, subscribe, unsubscribe, publish, on).
class RelayClient {
  constructor(url, log) {
    const EventEmitter = require('events'); this.ev = new EventEmitter(); this.url = url; this.log = log; this.subs = new Set(); this.ws = null; this.open();
  }
  get connected() { return !!this.ws && this.ws.readyState === 1; }
  on(n, f) { this.ev.on(n, f); return this; }
  open() {
    const WS = require('ws'); let ws;
    try { ws = new WS(this.url, { handshakeTimeout: 8000 }); } catch (e) { this.ev.emit('error', e); return this.retry(); }
    this.ws = ws;
    ws.on('open', () => { for (const t of this.subs) ws.send(JSON.stringify({ s: t })); this.ping = setInterval(() => { try { ws.send('{"p":1}'); } catch {} }, 25000); this.ev.emit('connect'); });
    ws.on('message', (d, bin) => { if (!bin) return; const b = Buffer.from(d), n = b[0]; this.ev.emit('message', b.subarray(1, 1 + n).toString('utf8'), b.subarray(1 + n)); });
    ws.on('error', (e) => this.ev.emit('error', e));
    ws.on('close', () => { clearInterval(this.ping); if (this.ws === ws) { this.ws = null; this.retry(); } });
  }
  retry() { clearTimeout(this.rt); this.rt = setTimeout(() => this.open(), 3000); }
  subscribe(t) { this.subs.add(t); if (this.connected) this.ws.send(JSON.stringify({ s: t })); }
  unsubscribe(t) { this.subs.delete(t); if (this.connected) this.ws.send(JSON.stringify({ u: t })); }
  publish(t, buf) { if (!this.connected) return; const tb = Buffer.from(t, 'utf8'); this.ws.send(Buffer.concat([Buffer.from([tb.length]), tb, buf])); }
}
function brokerConn(url, log) {
  let b = pool.get(url);
  if (b) return b;
  if (RELAYS.includes(url)) {
    const c = new RelayClient(url, log); b = { c, subs: new Map() };
    c.on('connect', () => { log('descoberta própria ok'); for (const t of b.subs.keys()) c.subscribe(t); }); c.on('error', (e) => log('descoberta própria erro', e.message));
    c.on('message', (t, payload) => { const hs = b.subs.get(t); if (hs) for (const h of hs) h(payload); });
    pool.set(url, b); return b;
  }
  const c = mqtt.connect(url, { connectTimeout: 8000, reconnectPeriod: 3000, keepalive: 30, clean: true, clientId: 'rs_' + crypto.randomBytes(6).toString('hex') });
  b = { c, subs: new Map() };
  c.on('connect', () => { log('broker ok', url); for (const t of b.subs.keys()) c.subscribe(t, { qos: 0 }); });
  c.on('error', (e) => log('broker erro', url, e.message));
  c.on('message', (t, payload) => { const hs = b.subs.get(t); if (hs) for (const h of hs) h(payload); });
  pool.set(url, b);
  return b;
}
class Signal {
  constructor(code, onMsg, log) {
    this.key = keyOf(code); this.topic = topicOf(code); this.onMsg = onMsg; this.log = log || (() => {});
    this.seen = new Set();
    this.handler = (payload) => {
      const m = open(this.key, payload);
      if (!m || !m.mid || this.seen.has(m.mid)) return;
      this.seen.add(m.mid); if (this.seen.size > 5000) this.seen = new Set([...this.seen].slice(-1000));
      this.onMsg(m);
    };
    this.brokers = BROKERS.map((url) => {
      const b = brokerConn(url, this.log);
      let hs = b.subs.get(this.topic);
      if (!hs) { hs = new Set(); b.subs.set(this.topic, hs); if (b.c.connected) b.c.subscribe(this.topic, { qos: 0 }); }
      hs.add(this.handler);
      return b;
    });
  }
  connected() { return this.brokers.some((b) => b.c.connected); }
  send(obj) {
    const buf = seal(this.key, { ...obj, mid: crypto.randomBytes(8).toString('hex') });
    for (const b of this.brokers) if (b.c.connected) b.c.publish(this.topic, buf, { qos: 0 });
  }
  close() {
    for (const b of this.brokers) {
      const hs = b.subs.get(this.topic); if (!hs) continue;
      hs.delete(this.handler);
      if (!hs.size) { b.subs.delete(this.topic); try { b.c.unsubscribe(this.topic); } catch {} }
    }
  }
}

class Tunnel {
  constructor(win, log, options = {}) {
    this.makeSignal=options.signalFactory || ((...args)=>new Signal(...args));
    this.win = win; this.log = log || ((...a) => console.log('[tunel]', ...a));
    this.role = null; this.signal = null; this.sockets = new Map(); this.server = null;
    this.localPort = null; this.ready = false; this.seq = 0; this.pendingAnswer = null;
  }
  // Abre a conexão com a descoberta própria ao iniciar, para a primeira sala não pagar a conexão fria.
  warm() { for (const url of RELAYS) try { brokerConn(url, this.log); } catch {} }
  emit(ev) { if (this.win && !this.win.isDestroyed()) this.win.webContents.send('tun:event', ev); }

  async inspect(code, {claim=null, timeoutMs=2500, claimMs=1500, connectMs=20000, presence=false, cover=false} = {}) {
    const hosts=new Map(),claims=new Map();if(claim)claims.set(claim.id,claim);
    const probeId=presence?crypto.randomBytes(8).toString('hex'):null;
    let preview=null,firstHostAt=0;
    const signal=this.makeSignal(code,m=>{
      if(m.t==='host'&&m.hostId){hosts.set(m.hostId,m.rank||{});if(!firstHostAt)firstHostAt=Date.now();}
      if(m.t==='claim'&&m.claim?.id)claims.set(m.claim.id,m.claim);
      if(probeId&&m.t==='preview'&&m.to===probeId&&m.hostId&&m.data){preview=m.data;if(!hosts.has(m.hostId))hosts.set(m.hostId,m.rank||{});}
    },this.log);
    // Pedido curto, repetido por perda no caminho. O host antigo responde normalmente, só sem a prévia.
    const until=async(ms,claiming)=>{
      const end=Date.now()+ms;
      while(Date.now()<end){
        if(!claiming&&hosts.size&&(!presence||preview||Date.now()-firstHostAt>=1000))return;
        signal.send(claiming?{t:'claim',claim}:{t:'probe',...(probeId?{pv:probeId,cover}:{})});
        await new Promise(r=>setTimeout(r,Math.min(250,Math.max(0,end-Date.now()))));
      }
    };
    try {
      const connectEnd=Date.now()+connectMs;
      while(!signal.connected()&&Date.now()<connectEnd)await new Promise(r=>setTimeout(r,Math.min(200,Math.max(0,connectEnd-Date.now()))));
      if(!signal.connected())return {state:'unknown'};
      await until(timeoutMs,false);
      if(hosts.size)return {state:'online',hosts:[...hosts.values()],...(presence?{presence:preview}:{})};
      if(!signal.connected())return {state:'unknown'};
      if(!claim)return {state:'offline'};
      await until(claimMs,true);
      if(hosts.size)return {state:'online',hosts:[...hosts.values()]};
      if(!signal.connected())return {state:'unknown'};
      const winner=[...claims.values()].sort((a,b)=>-compareClaims(a,b))[0];
      return {state:winner.id===claim.id?'won':'lost',winner};
    } finally {signal.close();}
  }

  // ---------- Anfitrião ----------
  // Se aparecerem 2 anfitriões com o mesmo código, fica o que tem mais gente;
  // empate: troca mais recente (epoch maior); depois quem entrou antes na sala.
  hostStart(code, port, rank, getClients, getRevision, getPresence) {
    this.stop();
    this.role = 'host'; this.port = port;
    const r = Array.isArray(rank) ? rank : [0, Date.now(), crypto.randomBytes(6).toString('hex')];
    this.rankNow = () => ({ clients: getClients ? getClients() : 1, epoch: r[0], joinedAt: r[1], id: String(r[2]), claim: rank?.claim || null, revision:getRevision?.()||0 });
    this.hostId = crypto.randomBytes(6).toString('hex');
    const nonces = new Map(), previews = new Map();
    const better = (a, b) => a.claim && b.claim ? compareClaims(a.claim,b.claim)>0 : (a.clients !== b.clients ? a.clients > b.clients : a.epoch !== b.epoch ? a.epoch > b.epoch : a.joinedAt !== b.joinedAt ? a.joinedAt < b.joinedAt : a.id < b.id);
    this.signal = this.makeSignal(code, (m) => {
      if(m.t==='probe'||m.t==='claim') {
        const signal=this.signal, hostId=this.hostId;
        signal?.send({t:'host',hostId,rank:this.rankNow()});
        if(m.t==='probe'&&getPresence&&typeof m.pv==='string'&&/^[a-f0-9]{16}$/.test(m.pv)){
          const cover=m.cover===true, now=Date.now();
          let entry=previews.get(cover);
          if(!entry||now-entry.at>=1000){entry={at:now,result:Promise.resolve().then(()=>getPresence(cover)).catch(()=>null)};previews.set(cover,entry);}
          entry.result.then(data=>{
            if(data&&signal===this.signal&&this.role==='host')signal.send({t:'preview',to:m.pv,hostId,data});
          });
        }
        return;
      }
      if (m.t === 'host' && m.hostId && m.hostId !== this.hostId && m.rank && typeof m.rank === 'object') {
        if (this.role === 'host' && better(m.rank, this.rankNow())) { this.log('outro anfitrião com prioridade maior, saindo'); this.emit({ type: 'yield' }); }
        return;
      }
      if (m.t !== 'join' || !m.from || !m.sdp) return;
      if (nonces.get(m.from) === m.nonce) return; // repetição do mesmo pedido
      nonces.set(m.from, m.nonce);
      this.emit({ type: 'join', peerId: m.from, nonce: m.nonce, sdp: m.sdp });
    }, this.log);
    const announce = () => { if (this.role === 'host' && this.signal) this.signal.send({ t: 'host', hostId: this.hostId, rank: this.rankNow() }); };
    this.announceTimer = setInterval(announce, 4000);
    setTimeout(announce, 1500);
  }
  hostAnswer(peerId, nonce, sdp) {
    if (!this.signal) return;
    // repete algumas vezes: o broker é "melhor esforço"
    let n = 0; const tick = () => { if (!this.signal || n++ > 4) return; this.signal.send({ t: 'answer', to: peerId, nonce, sdp }); setTimeout(tick, n === 1 ? 400 : 1500); };
    tick();
  }
  hostOpen(key) {
    const s = net.connect(this.port, '127.0.0.1');
    this.wire(key, s);
  }

  // ---------- Convidado ----------
  async guestStart(code) {
    this.stop();
    this.role = 'guest';
    this.peerId = crypto.randomBytes(6).toString('hex');
    this.signal = this.makeSignal(code, (m) => {
      const p = this.pendingAnswer;
      if (!p) return;
      if (m.t === 'host' && m.hostId) p.heardHost = true;
      if (m.t === 'answer' && m.to === this.peerId && m.nonce === p.nonce) p.finish({ ok: true, sdp: m.sdp });
    }, this.log);
    this.server = net.createServer((sock) => {
      if (!this.ready) return sock.destroy();
      const key = 'c' + (++this.seq);
      sock.pause();
      this.wire(key, sock);
      this.emit({ type: 'conn', key });
    });
    await new Promise((r, j) => { this.server.once('error', j); this.server.listen(0, '127.0.0.1', r); });
    this.localPort = this.server.address().port;
    return this.localPort;
  }
  // publica o pedido de entrada até o anfitrião responder
  guestOffer(sdp, timeoutMs = 20000, quick = false) {
    if (this.role !== 'guest') return Promise.resolve({ ok: false, error: 'cancelado' });
    const nonce = crypto.randomBytes(6).toString('hex');
    this.pendingAnswer?.finish({ ok: false, error: 'cancelado' });
    return new Promise((resolve) => {
      const t0 = Date.now();
      let timer, quietSince = null;
      const offer = { nonce, heardHost: false, finish: (result) => {
        clearTimeout(timer);
        if (this.pendingAnswer === offer) this.pendingAnswer = null;
        resolve(result);
      } };
      this.pendingAnswer = offer;
      const tick = () => {
        if (this.pendingAnswer !== offer) return;
        const now = Date.now(), connected = this.signal?.connected();
        if (now - t0 >= timeoutMs) return offer.finish({ ok: false, error: !connected ? 'nobroker' : offer.heardHost ? 'p2p' : 'notfound' });
        // Ausência é provisória: só encurta a entrada manual, nunca a eleição ou a reconexão.
        if (connected) {
          quietSince ??= now;
          if (quick && !offer.heardHost && now - quietSince >= 3000) return offer.finish({ ok: false, error: 'notfound' });
          if (quick && !offer.heardHost) this.signal.send({ t: 'probe' });
          this.signal.send({ t: 'join', from: this.peerId, nonce, sdp });
        } else quietSince = null;
        timer = setTimeout(tick, connected ? 500 : 200);
      };
      tick();
    });
  }
  setReady(v) {
    this.ready = v;
    if (!v) for (const [k, s] of this.sockets) { s.destroy(); this.sockets.delete(k); }
  }

  // ---------- Pontes TCP <-> canal ----------
  wire(key, s) {
    this.sockets.set(key, s);
    s.setNoDelay(true);
    s.on('data', (d) => this.emit({ type: 'data', key, data: d }));
    const end = () => { if (this.sockets.get(key) === s) { this.sockets.delete(key); this.emit({ type: 'close', key }); } };
    s.on('close', end); s.on('error', end);
  }
  data(key, buf) { const s = this.sockets.get(key); if (s) s.write(Buffer.from(buf)); }
  close(key) { const s = this.sockets.get(key); if (s) { this.sockets.delete(key); s.end(); setTimeout(() => s.destroy(), 2000); } }
  closePeer(prefix) { for (const k of [...this.sockets.keys()]) if (k.startsWith(prefix)) this.close(k); }
  pause(key) { const s = this.sockets.get(key); if (s) s.pause(); }
  resume(key) { const s = this.sockets.get(key); if (s) s.resume(); }

  stop() {
    clearInterval(this.announceTimer);
    this.pendingAnswer?.finish({ ok: false, error: 'cancelado' });
    if (this.signal) { this.signal.close(); this.signal = null; }
    for (const s of this.sockets.values()) s.destroy();
    this.sockets.clear();
    if (this.server) { try { this.server.close(); } catch {} this.server = null; }
    this.role = null; this.ready = false;
  }
}

module.exports = { Tunnel, norm };
