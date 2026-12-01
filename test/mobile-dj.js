// Adaptador de QA: só resolve faixas conhecidas e entrega WAVs locais.
// A sala, enfileiramento, remoção, broadcasts e HTTP de áudio são os do produto.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const titles = ['Tom QA 440 Hz', 'Tom QA 550 Hz', 'Tom QA 660 Hz'];
function localDJ(dir) {
  const duration = 45, rate = 8000;
  const files = titles.map((_, i) => {
    const samples = rate * duration, length = samples * 2;
    const wav = Buffer.alloc(length + 44);
    wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(length, 40);
    for (let j = 0; j < samples; j++) wav.writeInt16LE(Math.round(819 * Math.sin(2 * Math.PI * (440 + 110 * i) * j / rate)), 44 + j * 2);
    const file = path.join(dir, `tom-${i}.wav`);
    fs.writeFileSync(file, wav);
    return file;
  });
  return {
    async ensure() {},
    async resolve(input) {
      const fixture = titles.indexOf(input);
      assert.notEqual(fixture, -1, 'A suíte só aceita faixas locais conhecidas');
      return [{ id: randomUUID(), title: input, source: 'fixture-local', duration, fixture }];
    },
    async fetchAudio(item) { return item._file = files[item.fixture]; },
    forget() {}, // os WAVs ainda podem servir à faixa seguinte; o processo pai apaga a pasta toda
  };
}

async function exerciseDJ({ BrowserWindow, port, hostKey, ev, wait, click, tap, shot, pane }) {
  // Abre o renderer de PC do repositório via file://, sem inicializar túnel/turn do main.js.
  const pc = new BrowserWindow({ width: 1250, height: 760, show: false, webPreferences: {
    offscreen: true, backgroundThrottling: false,
    partition: 'dj-qa-pc', webSecurity: false, // somente essa janela isolada: módulos ES locais + sala loopback
  } });
  try {
    pc.webContents.session.webRequest.onBeforeRequest(({url}, callback) => {
      callback({cancel: !/^(file:|data:|blob:|(?:https?|ws):\/\/127\.0\.0\.1:)/.test(url)});
    });
    pc.webContents.setAudioMuted(true);
    await pc.loadFile(path.resolve(__dirname, '../app/index.html'));
    const desktop = code => pc.webContents.executeJavaScript(code, true);
    const untilPC = async (code, timeout = 5000) => {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        if (await desktop(code)) return;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      throw Error(`Desktop DJ: tempo esgotado (${code})`);
    };
    await untilPC('!!window.__resenha && !document.body.classList.contains("web-viewer")');
    await desktop(`(() => {
      const R = window.__resenha, field = document.querySelector('#home-name');
      field.value = 'Anfitrião QA'; field.dispatchEvent(new Event('input'));
      Object.assign(R.S, {isHost:true, hostKey:${JSON.stringify(hostKey)}});
      R.connect(R.parseAddr('127.0.0.1:${port}'), '', true);
    })()`);
    await untilPC('!!window.__resenha.S.myId');
    assert.equal(await desktop('window.__resenha.S.users.get(window.__resenha.S.myId)?.isHost'), true);
    await untilPC(`!!document.querySelector('.invite-dialog [data-close]')`);
    await desktop(`document.querySelector('.invite-dialog [data-close]').click()`);
    await untilPC(`!document.querySelector('.invite-dialog')`);
    await desktop("window.__resenha.joinVoice('lobby')");
    await untilPC('window.__resenha.V.joined');
    await pane('call');
    await click('#btn-dj');
    await wait(`!!document.querySelector('#dj-in')`);
    await desktop('window.__resenha.openDJPanel()');
    await untilPC(`!!document.querySelector('#dj-in')`);
    await wait(`!document.querySelector('#toasts .toast')`, 12000);
    const q = n => `window.__resenha.S.dj.queue.length === ${n} && document.querySelectorAll('#dj-body .dj-queue [data-rm]').length === ${n}`;
    const both = async n => { await wait(q(n)); await untilPC(q(n)); };
    const state = `(() => {
      const {S,V} = window.__resenha;
      return {current:S.dj.current?.title, queue:S.dj.queue.map(({id,title,addedBy}) => ({id,title,addedBy})),
        table:[...document.querySelectorAll('#dj-body .dj-queue .dj-it > div:first-child')].map(el => el.textContent),
        visibleIds:[...document.querySelectorAll('#dj-body .dj-queue [data-rm]')].map(el => el.dataset.rm),
        audio:V.djAudio?.currentTime || 0, duration:V.djAudio?.duration || 0};
    })()`;
    const addPwa = async title => {
      await ev(`document.querySelector('#dj-in').value = ${JSON.stringify(title)}`);
      await tap('#dj-go');
    };
    await both(0);
    await addPwa(titles[0]);
    const playing = time => `(() => { const a = window.__resenha.V.djAudio; return a && !a.paused && a.readyState >= 2 && a.currentTime > ${time}; })()`;
    await wait(playing(0.2), 10000);
    await untilPC(playing(0.2), 10000);
    await addPwa(titles[1]);
    await both(1);
    await desktop(`document.querySelector('#dj-in').value = ${JSON.stringify(titles[2])}; document.querySelector('#dj-go').click()`);
    await both(2);
    const pwa = await ev(state), host = await desktop(state);
    for (const view of [pwa, host]) {
      assert.equal(view.current, titles[0]);
      assert.deepEqual(view.table, titles.slice(1));
      assert.deepEqual(view.visibleIds, view.queue.map(item => item.id));
      assert.equal(view.duration, 45);
      assert.ok(view.audio > 0.2);
    }
    assert.deepEqual(pwa.queue, host.queue);
    assert.deepEqual(pwa.queue.map(x => x.addedBy), ['Layout', 'Anfitrião QA']);
    await shot('dj-pwa-fila-2');
    if (process.env.RESENHA_MOBILE_SHOTS) {
      const screenshot = await pc.webContents.capturePage();
      fs.writeFileSync(path.join(process.env.RESENHA_MOBILE_SHOTS, 'dj-pc-fila-2.png'), screenshot.toPNG());
    }
    await tap(`#dj-body [data-rm="${pwa.queue[0].id}"]`);
    await both(1);
    const after = { pwa: (await ev(state)).table, pc: (await desktop(state)).table };
    assert.deepEqual(after, { pwa: [titles[2]], pc: [titles[2]] });
    await wait(playing(pwa.audio + 0.1));
    await untilPC(playing(host.audio + 0.1));
    const timeAfter = { pwa: (await ev(state)).audio, pc: (await desktop(state)).audio };
    console.log('PASS: DJ local 0 → 1 → 2 → 1 nas duas interfaces:', JSON.stringify({pwa, host, after, timeAfter}));
  } finally { pc.destroy(); }
}

module.exports = { localDJ, exerciseDJ };
