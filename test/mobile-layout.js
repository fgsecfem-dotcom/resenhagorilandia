// O processo pai espera o Electron fechar para apagar o perfil (no Windows o Chromium mantém arquivos abertos).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process');
  const temp = process.env.RESENHA_MOBILE_TEST_ROOT || os.tmpdir();
  const dir = fs.mkdtempSync(path.join(temp, 'resenha-layout-'));
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const run = (...args) => {
    const child = spawnSync(require('electron'), [`--user-data-dir=${path.join(dir, 'chromium')}`, ...args], { env, stdio: 'inherit', timeout: 120_000 });
    if (child.error) throw child.error;
    return child.status ?? 1;
  };
  try {
    process.exitCode = run(path.resolve(__dirname, '../pwa/build-pwa.js'), path.join(dir, 'pwa')) || run(__filename, ...process.argv.slice(2), dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  return;
}
const { app, BrowserWindow } = require('electron');
const { createServer } = require('../server');
// O Electron não pode encerrar com código 0 enquanto finish() aguarda o servidor.
app.on('window-all-closed', () => {});
const delay = ms => new Promise(r => setTimeout(r, ms));
const dir = process.argv[process.argv.length - 1];
if (!fs.existsSync(path.join(dir, 'pwa'))) throw Error('Rode com npm run test:mobile-layout');
app.setPath('userData', path.join(dir, 'chromium'));
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
const android = 'Mozilla/5.0 (Linux; Android 13; Pixel 3a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const sizes = [[360,740,android], [390,844,ios], [430,932,ios], [844,390,ios], [820,1180,android]];
let win, server, web;
const invite = 'K7P4-QX9M';
const themes = ['resenha', 'vidro', 'sintonia', 'ape', 'caderno', 'mergulho'];
const regression = process.argv.includes('--regressao-local');
const types = { '.html':'text/html', '.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css', '.json':'application/json',
  '.webmanifest':'application/manifest+json', '.wasm':'application/wasm', '.png':'image/png', '.woff2':'font/woff2' };
let mobileResponse = null, clientFailure = null, clientResponse;

async function serveBuild(roomPort) {
  const root = path.join(dir, 'pwa');
  web = http.createServer(async (req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
    const file = path.resolve(root, name);
    if (!file.startsWith(root + path.sep)) { res.writeHead(404).end(); return; }
    if (name === 'client.js') {
      if (clientFailure === '404') return res.writeHead(404).end();
      if (clientFailure === 'aguardando') await clientResponse;
      if (clientFailure === 'avaliacao') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end('throw new Error("falha de avaliação induzida")');
    }
    if (name === 'mobile.js' && mobileResponse && !await mobileResponse) { res.writeHead(404).end(); return; }
    try {
      const body = await fs.promises.readFile(file);
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  const webPort = Number(process.env.RESENHA_MOBILE_WEB_PORT) || await freePort(roomPort);
  assert.notEqual(webPort, roomPort, 'O build PWA e a sala precisam de portas diferentes');
  await new Promise((resolve, reject) => web.once('error', reject).listen(webPort, '127.0.0.1', resolve));
  return `http://127.0.0.1:${web.address().port}`;
}

async function freePort(exclude) {
  // Portas 9401–9405 são as reservadas para este trabalho; o teste não usa outras.
  for (let port = 9401; port <= 9405; port++) {
    if (port === exclude) continue; // No Windows o bind IPv4 pode não detectar o listener dual stack.
    const probe = net.createServer();
    const ok = await new Promise(resolve => probe.once('error', () => resolve(false)).listen(port, '127.0.0.1', () => resolve(true)));
    if (ok) { await new Promise(resolve => probe.close(resolve)); return port; }
  }
  throw Error('Sem porta livre entre 9401 e 9405');
}

app.whenReady().then(async () => {
  const port = Number(process.env.RESENHA_MOBILE_ROOM_PORT) || await freePort();
  const hostKey = regression ? require('node:crypto').randomUUID() : undefined;
  server = createServer({ port, code: invite, roomName: 'Sala de teste', dataDir: path.join(dir, 'room'), hostKey, log: (...args) => console.error('Servidor:', ...args) });
  await server.listen();
  const origin = await serveBuild(port);
  win = new BrowserWindow({ show: false, webPreferences: { offscreen: true, backgroundThrottling: false } });
  await win.loadURL('about:blank');
  const wc = win.webContents;
  wc.debugger.attach();
  const cdp = async (method, args) => {
    let timer;
    try {
      return await Promise.race([wc.debugger.sendCommand(method, args),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Error('CDP sem resposta: ' + method)), 6000); })]);
    } finally { clearTimeout(timer); }
  };
  const ev = async expression => {
    const r = await cdp('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true, userGesture:true});
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const wait = async (js, timeout = 3000) => {
    const until = Date.now() + timeout;
    while (Date.now() < until) { if(await ev(js)) return; await delay(30); }
    throw Error('Tempo esgotado: ' + js);
  };
  const click = selector => ev(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const size = async (width, height, userAgent) => {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true,
      screenOrientation: { type: width > height ? 'landscapePrimary' : 'portraitPrimary', angle: width > height ? 90 : 0 } });
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await cdp('Emulation.setUserAgentOverride', { userAgent });
    await wait(`innerWidth === ${width} && innerHeight === ${height}`);
    await delay(50);
  };
  const issues = [];
  const samples = [];
  const shot = async name => {
    if (!process.env.RESENHA_MOBILE_SHOTS) return;
    const image = await cdp('Page.captureScreenshot', {format:'png'});
    fs.writeFileSync(path.join(process.env.RESENHA_MOBILE_SHOTS, name + '.png'), Buffer.from(image.data, 'base64'));
  };
  async function measure(screen, selectors, scope = '') {
    const report = await ev(`(${function(selectors, scope){
      const root = document.documentElement;
      const targets = new Map();
      const visible = el => el && el.getClientRects().length && getComputedStyle(el).visibility === 'visible' && !el.closest('[inert]');
      for (const selector of selectors) {
        const elements = [...document.querySelectorAll(selector)].filter(visible);
        if (!elements.length) targets.set(selector, null);
        elements.forEach((el, index) => targets.set(index ? `${selector}:${index + 1}` : selector, el));
      }
      const rootEl = scope ? document.querySelector(scope) : null;
      const query = 'button:not(:disabled), [role=button], [role=menuitem], summary, .ctx-item, input:not([type=hidden],[type=file],:disabled), textarea:not(:disabled), select:not(:disabled)';
      for (const el of rootEl?.querySelectorAll(query) || []) {
        if (!visible(el) || [...targets.values()].includes(el)) continue;
        const label = el.id || el.getAttribute('aria-label') || el.textContent.trim().slice(0,45) || el.tagName;
        targets.set(label + ':' + targets.size, el);
      }
      const body = document.body;
      const widths = () => [root.scrollWidth, body.scrollWidth];
      const raw = widths();
      const ambient = document.querySelector('canvas#ambient[aria-hidden=true]');
      const isClipped = el => ['hidden', 'clip'].includes(getComputedStyle(el).overflowX);
      let decoration = null;
      if (Math.max(...raw) > innerWidth && ambient && getComputedStyle(ambient).pointerEvents === 'none'
        && !ambient.getAttribute('tabindex') && isClipped(root) && isClipped(body)) {
        const style = ambient.getAttribute('style');
        try {
          ambient.style.setProperty('display', 'none', 'important');
          const adjusted = widths();
          if (adjusted.some((n, i) => n < raw[i])) decoration = {element: 'canvas#ambient', adjusted};
        } finally {
          if (style === null) ambient.removeAttribute('style'); else ambient.setAttribute('style', style);
        }
      }
      const wideControls = [...targets].filter(([, el]) => {
        if (!el) return false;
        const {left, right} = el.getBoundingClientRect();
        return left < -1 || right > innerWidth + 1;
      }).map(([label]) => label);
      const scrollable = [rootEl, ...(rootEl?.querySelectorAll('*') || [])].filter(el => el && visible(el)
        && el.clientWidth && el.scrollWidth > el.clientWidth + 1
        && ['auto', 'scroll'].includes(getComputedStyle(el).overflowX)).map(el => el.id || el.className || el.tagName);
      return {theme:root.dataset.tk, width: innerWidth, height: innerHeight, raw, decoration,
        overflow: Math.max(...(decoration?.adjusted || raw)), wideControls, scrollable,
        controls: [...targets].map(([selector, el]) => {
          const r = el?.getBoundingClientRect();
          return [selector, r?.width || 0, r?.height || 0,
            el?.matches('input:not([type=color],[type=range],[type=checkbox]),textarea,select') ? parseFloat(getComputedStyle(el).fontSize) : null];
        }) };
    }})(${JSON.stringify(selectors)},${JSON.stringify(scope)})`);
    const label = `${report.theme} ${screen} @${report.width}×${report.height}`;
    if (report.overflow > report.width) issues.push(`${label}: overflow real ${report.overflow}px`);
    if (report.wideControls.length) issues.push(`${label}: controle fora da tela: ${report.wideControls.join(', ')}`);
    if (report.scrollable.length) issues.push(`${label}: rolagem horizontal: ${report.scrollable.join(', ')}`);
    for(const [sel, w, h, font] of report.controls) {
      const label = `${report.theme} ${screen} @${report.width}×${report.height}: ${sel}`;
      if(w < 43.95 || h < 43.95) issues.push(`${label} ${w.toFixed(1)}×${h.toFixed(1)} <44`);
      if(font !== null && font < 16) issues.push(`${label} fonte ${font}px <16`);
    }
    samples.push({screen, ...report});
  }

  // Só a descoberta externa é substituída: mesmo build, e HTTP/WS reais da sala local.
  await win.loadURL(origin);
  await cdp('Page.enable');
  await cdp('Network.enable');
  await cdp('Network.setBypassServiceWorker', { bypass: true });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `
    localStorage.setItem('resenha.profile', JSON.stringify({name:'Layout',color:'#935536'}));
    localStorage.setItem('resenha.settings', JSON.stringify({reduceMotion:true}));
    localStorage.setItem('resenha.usoAviso', 'true'); // consentimento já mostrado: sem ele a contagem não começa
    window.qaInviteTouches = 0;
    document.addEventListener('touchend', e => { if (e.isTrusted && e.target.id === 'btn-join') window.qaInviteTouches++; }, true);
    Object.defineProperty(window, 'RESENHA_PWA', { configurable:true, set(pwa) {
      Object.defineProperty(window, 'RESENHA_PWA', { value: Object.assign(pwa, {
        base: 'http://127.0.0.1:${port}',
        connect: async code => { if (code !== '${invite}') throw Error('notfound'); },
        http: async ({path}) => {
          const res = await fetch('http://127.0.0.1:${port}' + path);
          if (!res.ok) throw Error('Sala de QA: HTTP ' + res.status + ' em ' + path);
          return {body: await res.arrayBuffer()};
        },
        socket: () => new WebSocket('ws://127.0.0.1:${port}'),
      }) });
    } });` });
  const tap = async selector => {
    await ev(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);
    await delay(45);
    const [x,y,hit] = await ev(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)}), r = el.getBoundingClientRect();
      const x = r.x + r.width/2, y = r.y + r.height/2;
      return [x,y,el.contains(document.elementFromPoint(x,y))];
    })()`);
    assert.ok(hit, `Toque encoberto: ${selector}`);
    await cdp('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{x,y}]});
    await cdp('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
    await delay(45);
  };
  const readJoin = () => ev(`({disabled:document.querySelector('#btn-join').disabled,
    status:document.querySelector('#pwa-entry-status:not([hidden])')?.textContent || document.querySelector('#home-error').textContent,
    button:document.querySelector('#btn-join').textContent, value:document.querySelector('#join-addr').value,
    validation:document.querySelector('#home-error').textContent, touches:window.qaInviteTouches})`);
  const enter = async value => {
    await ev(`document.querySelector('#join-addr').value = ${JSON.stringify(value)}`);
    await tap('#btn-join');
  };
  const load = async suffix => {
    await win.loadURL(origin + suffix);
    await wait(`document.body.classList.contains('web-viewer')`);
  };
  const joinedInvite = async () => {
    try { await wait(`!!window.__resenha.S.myId`); }
    catch (e) { console.error('Entrada:', await readJoin()); throw e; }
    assert.equal(await ev(`window.__resenha.S.code`), invite);
    await wait(`(() => {
      const { counts } = JSON.parse(localStorage.getItem('resenha.uso.diario') || '{}');
      return counts?.abriu >= 1 && counts?.convite >= 1 && counts?.celular >= 1;
    })()`);
  };
  const link = `${origin}/#${invite}`;
  await size(...sizes[1]);
  for (const mode of ['404', 'bloqueado', 'aguardando', 'avaliacao']) {
    clientFailure = mode;
    let releaseClient;
    if (mode === 'aguardando') clientResponse = new Promise(resolve => { releaseClient = resolve; });
    if (mode === 'bloqueado') await cdp('Network.setBlockedURLs', {urls: ['*/client.js']});
    const start = Date.now();
    // Page.navigate não espera pelo módulo cujo pedido fica em aberto.
    await cdp('Page.navigate', {url: `${origin}/?cliente=${mode}#${invite}`});
    await wait(`location.search === '?cliente=${mode}' && !!document.querySelector('#pwa-entry-status')`);
    await wait(`document.querySelector('#btn-join')?.textContent === 'Recarregar'`, 8000).catch(async e => {
      console.error('Cliente principal sem saída:', mode, await readJoin());
      throw e;
    });
    const failure = await readJoin();
    assert.deepEqual({ disabled: failure.disabled, validation: failure.validation }, { disabled: false, validation: '' });
    assert.match(failure.status, /não deu para carregar.*entrada/i);
    assert.equal(await ev(`document.querySelector('#btn-create-toggle').hidden`), true, 'não oferece Criar sala');
    console.log(`Cliente principal ${mode}: ${Date.now() - start} ms`, JSON.stringify(failure));
    if (process.env.RESENHA_MOBILE_SHOTS) {
      const shot = await cdp('Page.captureScreenshot', {format:'png'});
      fs.writeFileSync(path.join(process.env.RESENHA_MOBILE_SHOTS, `cliente-${mode}.png`), Buffer.from(shot.data, 'base64'));
    }
    if (mode === 'bloqueado') await cdp('Network.setBlockedURLs', {urls: []});
    clientFailure = null;
    if (releaseClient) {
      releaseClient();
      await wait(`!!document.querySelector('#pwa-install')`);
      const late = await readJoin();
      assert.equal(late.button, 'Recarregar');
      assert.equal(late.disabled, false, 'o cliente atrasado não invalida a ação de recuperação');
      console.log('PASS: client.js chegou depois do prazo e Recarregar continuou acionável');
    }
    await tap('#btn-join');
    await wait(`!document.querySelector('#btn-join')?.disabled && document.querySelector('#pwa-entry-status')?.hidden && document.querySelector('#join-addr').value === '${invite}'`);
    assert.equal(await ev('window.qaInviteTouches'), 0, 'Recarregar deve navegar de verdade');
    await tap('#btn-join');
    await joinedInvite();
    console.log(`PASS: cliente ${mode} → toque em Recarregar → mesma sala ${invite}`);
  }
  let release;
  mobileResponse = new Promise(resolve => { release = resolve; });
  await load('/?mobile=atrasado');
  await enter(invite);
  const delayed = await readJoin();
  release(true);
  await wait(`!!document.querySelector('#pwa-install')`);
  assert.equal(await ev(`document.querySelector('#join-addr').value`), invite, 'não sobrescreve o código digitado durante a espera');
  await tap('#btn-join');
  await joinedInvite();
  mobileResponse = new Promise(resolve => { release = resolve; });
  await load(`/?mobile=ausente#${invite}`);
  await enter(link);
  release(false);
  await wait(`document.querySelector('#btn-join').textContent === 'Recarregar'`).catch(() => {});
  const failed = await readJoin();
  console.log('Convite / módulo:', JSON.stringify({delayed, failed}));
  assert.equal(delayed.disabled, true, 'Entrar deve estar desabilitado enquanto mobile.js não responde');
  assert.equal(delayed.touches, 1);
  assert.equal(failed.touches, 1);
  assert.equal(delayed.validation, '');
  assert.equal(failed.validation, '');
  assert.match(delayed.status, /preparando.*entrada/i);
  assert.match(failed.status, /não deu para carregar.*entrada/i);
  assert.equal(failed.button, 'Recarregar');
  mobileResponse = null;
  const reloaded = new Promise(resolve => wc.once('did-finish-load', resolve));
  await tap('#btn-join');
  await Promise.race([reloaded, delay(3500).then(() => { throw Error('Recarregar não navegou'); })]);
  await wait(`document.querySelector('#pwa-install') && document.querySelector('#join-addr').value === '${invite}'`);
  await enter(link);
  await joinedInvite();
  await load('/?mobile=restabelecido');
  await wait(`document.querySelector('#pwa-install') && !document.querySelector('#btn-join').disabled`);
  await enter('??');
  assert.match((await readJoin()).status, /cole o link do convite/i, 'só um convite malformado recebe erro de formato');
  await click('#home-profile-d summary');
  for (const theme of themes) {
    await ev(`applyTheme('${theme}')`);
    for (const viewport of theme === 'resenha' ? sizes : [sizes[1], sizes[3]]) {
      await size(...viewport);
      await measure('entrada', ['#home-name', '#home-color', '#join-addr', '#btn-join'], '#home');
    }
  }
  await ev(`applyTheme('resenha')`);
  await size(...sizes[0]);
  await click('#home-profile-d summary');
  await enter(link);
  await joinedInvite();
  await ev(`document.querySelectorAll('.first-tip button').forEach(b => b.click())`);
  const modal = '#modal-root .overlay:not([inert]) .modal';
  if (process.argv.includes('--alvo-reduzido')) await ev(`(() => {
    const el = document.querySelector('#btn-invite');
    for (const prop of ['height', 'min-height', 'max-height']) el.style.setProperty(prop, '40px', 'important');
  })()`);
  if (process.argv.includes('--overflow-real')) await ev(`document.body.insertAdjacentHTML('beforeend',
    '<button style="position:absolute;left:0;top:0;width:calc(100% + 60px)">Regressão de overflow intencional</button>')`);
  const pane = name => click(`#web-nav [data-mobile-pane=${name}]`);
  const joinCall = async () => {
    await pane('call');
    await click('.vc-join');
    await wait(`window.__resenha.V.joined || !!document.querySelector('#mic-test-skip')`);
    if (await ev(`!!document.querySelector('.overlay:not([inert]) #mic-test-skip')`)) await click('#mic-test-skip');
    await wait('window.__resenha.V.joined', 12000).catch(async error => {
      console.error('Entrada na call:', await ev(`({ context:window.__resenha.V.ctx?.state,
        mic:!!window.__resenha.V.raw, notices:document.querySelector('#toasts')?.textContent })`));
      throw error;
    });
  };
  const back = async selector => {
    await wait(`history.state?.resenhaMobileLayer === true`);
    await ev('history.back()');
    try { await wait(`!document.querySelector(${JSON.stringify(selector)}) && !!window.__resenha.S.myId`); }
    catch (e) { console.error('Voltar:', await ev(`({state:history.state, path:location.search, dialogs:[...document.querySelectorAll('[role=dialog]')].map(d=>d.className)})`)); throw e; }
  };
  const settings = async () => {
    await pane('sidebar');
    await click('#btn-settings');
    await wait(`!!document.querySelector('${modal}.web-settings')`);
  };
  const setTheme = async theme => {
    await settings();
    await click('#st-tab-aparencia');
    await click(`[data-web-theme=${theme}]`);
    await wait(`document.documentElement.dataset.tk === '${theme}'`);
    const labels = await ev(`({
      titles:[...document.querySelectorAll('${modal} .settings-row-title')].map(x => x.textContent),
      note:document.querySelector('${modal} .web-theme-note')?.textContent || '',
      colorOnly:[...(document.querySelector('${modal} .web-theme-note')?.closest('.settings-row').querySelectorAll('[data-web-theme]') || [])].map(x => x.dataset.webTheme),
      skinActive:window.ResenhaSkins?.active || null,
      roomMap:!!document.querySelector('#web-nav [data-mobile-pane=call]')
    })`);
    assert.ok(labels.titles.includes('Variantes de cor'), 'temas de sala inteira devem aparecer como variantes de cor');
    assert.match(labels.note, /mudam só as cores/);
    assert.deepEqual(labels.colorOnly.sort(), ['ape', 'caderno', 'mergulho', 'sintonia']);
    assert.equal(labels.skinActive, null, 'no celular a sala inteira do tema não monta');
    assert.ok(labels.roomMap, 'a navegação do celular continua a mesma');
    await back(modal);
  };
  if (regression) {
    await size(...sizes[1]);
    await joinCall();
    // Deixa passar avisos de presença/voz. A confirmação de cor é medida separadamente.
    await wait(`!document.querySelector('#toasts .toast')`, 12000);
    await require('./mobile-appearance').exerciseAppearance({ ev, wait, tap, shot, settings, size: () => size(...sizes[3]) });
    return;
  }
  const keyboards = [];
  const screen = await ev(`({width:innerWidth,height:innerHeight})`);
  assert.deepEqual(screen, {width:360,height:740});
  await joinCall();
  const peer = new (require('ws'))(`ws://127.0.0.1:${port}`);
  await new Promise((resolve,reject) => { peer.once('open',resolve); peer.once('error',reject); });
  const welcomed = new Promise(resolve => peer.on('message', data => {
    const m = JSON.parse(data);
    if (m.t === 'welcome') resolve(m.id);
  }));
  peer.send(JSON.stringify({t:'hello', cid:'layout-peer', name:'Outra pessoa'}));
  const peerId = await Promise.race([welcomed, delay(3000).then(() => { throw Error('Pessoa de QA não entrou'); })]);
  peer.send(JSON.stringify({t:'state', voiceChannel: await ev('window.__resenha.V.channel')}));
  const peerRow = `#voice-channels .vu[data-uid="${peerId}"]`;
  const peerTile = `#call-stage [data-key="user:${peerId}"]`;
  await wait(`!!document.querySelector(${JSON.stringify(peerRow)})`);
  await pane('chat');
  await ev(`document.querySelector('#input').value = 'Texto comprido para conferir o botão de opções sem ficar em cima das palavras.'; window.__resenha.sendMessage()`);
  await wait(`!!document.querySelector('.msg.mine .msg-web-menu')`);
  const png = path.join(dir, 'Imagem QA.png');
  const doc = path.join(dir, 'Documento de teste com nome bem comprido para o chat.txt');
  fs.copyFileSync(path.join(dir, 'pwa', 'pwa-icon-192.png'), png);
  fs.writeFileSync(doc, 'Anexo de teste do layout.');
  await cdp('DOM.enable');
  const {root: {nodeId: documentId}} = await cdp('DOM.getDocument');
  const {nodeId: picker} = await cdp('DOM.querySelector', {nodeId: documentId, selector: '#file-input'});
  const chooseFiles = (...files) => cdp('DOM.setFileInputFiles', {nodeId: picker, files});
  await chooseFiles(png, doc);
  await wait(`document.querySelectorAll('#pending-files .pf').length === 2`);
  await click('#btn-send');
  await wait(`!!document.querySelector('.msg.mine .att-file') && document.querySelector('.msg.mine .att-img')?.naturalWidth === 192`);
  await pane('call');
  await ev(`(() => {
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360;
    canvas.getContext('2d').fillRect(0,0,640,360);
    const r = window.__resenha;
    r.startShareWithStream(canvas.captureStream(5), '720p30');
    // A janela de teste não aparece na área de trabalho. Mostre a prévia local para medir seus controles.
    r.V.windowVisible = true;
    r.V.previewHidden = false;
    r.renderCall();
  })()`);
  await wait(`!!document.querySelector('#call [data-full]')`);
  for (const theme of themes) {
    if (theme !== 'resenha') await setTheme(theme);
    for (const viewport of [sizes[1], sizes[3]]) {
      await size(...viewport);
      await pane('sidebar');
      await measure('sala', ['#btn-invite', '#text-channels [data-ch]', '#voice-channels [data-vch]', '#voice-channels .vu[data-uid]'], '#sidebar');
      await measure('navegação', ['#web-nav [data-mobile-pane]']);
      await click('#room-header');
      await wait(`document.querySelector('#room-header').classList.contains('open')`);
      await measure('menu da sala', ['#room-menu [role=menuitem]'], '#room-menu');
      await back('#room-header.open');
      await click(peerRow);
      await wait(`!!document.querySelector('#ctx-menu:not(.hidden) #cdm')`);
      await measure('cartão de pessoa (Sala)', ['#cv', '#ctx-menu .ctx-item.check', '#cdm'], '#ctx-menu');
      await back('#ctx-menu:not(.hidden):not([inert])');
      await settings();
      await click('#st-tab-aparencia');
      await measure('temas', ['#web-motion', '[data-web-theme]', `${modal} [data-close]`], modal);
      await click('[data-settings-back]'); await click('#st-tab-perfil');
      await measure('perfil', ['#web-name', '#web-color', `${modal} [data-close]`], modal);
      await back(modal);
      await pane('chat');
      await measure('chat', ['#input', '#btn-send', '#btn-attach', '.right-nav [data-right=dm]', '.msg.mine .msg-web-menu'], '#chat');
      const overlap = await ev(`(() => {
        const row = document.querySelector('.msg.mine');
        return row.querySelector('.text').getBoundingClientRect().right > row.querySelector('.msg-web-menu').getBoundingClientRect().left;
      })()`);
      if(overlap) issues.push(`opções da mensagem sobrepõem o texto @${viewport[0]}`);
      await click('.msg.mine .msg-web-menu');
      await wait(`!!document.querySelector('#ctx-menu:not(.hidden) .ctx-item')`);
      await measure('opções da mensagem', ['#ctx-menu .ctx-item'], '#ctx-menu');
      await back('#ctx-menu:not(.hidden):not([inert])');
      await chooseFiles(doc);
      await wait(`!!document.querySelector('#pending-files .rm')`);
      await measure('anexo pendente', ['#btn-attach', '#pending-files .rm', '#btn-send'], '#composer');
      if (theme === 'resenha') await shot(`anexo-pendente-${viewport[0]}`);
      await click('#pending-files .rm');
      await measure('anexos enviados', ['.att-img', '.att-file .att-dl'], '.atts');
      await click('.att-img');
      await wait(`document.querySelector('.lightbox img')?.naturalWidth === 192`);
      await measure('visualização do anexo', ['.lightbox-download'], '.lightbox');
      if (theme === 'resenha') await shot(`anexo-aberto-${viewport[0]}`);
      await click('.lightbox img');
      const keyboardHeight = viewport[1] === 844 ? 510 : 220;
      await ev(`(() => {
        document.querySelector('#input').focus({preventScroll:true});
        Object.defineProperties(visualViewport, {
          height: { configurable:true, value:${keyboardHeight} },
          offsetTop: { configurable:true, value:0 },
        });
        visualViewport.dispatchEvent(new Event('resize'));
      })()`);
      // Espere o rAF que consome a altura da VisualViewport, não apenas o atributo do modo teclado.
      const applied = `document.documentElement.style.getPropertyValue('--web-height')`;
      await wait(`document.body.hasAttribute('data-web-keyboard') && ${applied} === '${keyboardHeight}px' && document.documentElement.style.getPropertyValue('--web-top') === '0px'`);
      const composerBottom = await ev(`new Promise(resolve => requestAnimationFrame(() => {
        resolve(document.querySelector('#composer').getBoundingClientRect().bottom);
      }))`);
      await measure('teclado simulado', ['#input', '#btn-send', '#btn-attach']);
      if (composerBottom > keyboardHeight || composerBottom < keyboardHeight - 40) issues.push(`${theme}: compositor fora da área útil: ${composerBottom}/${keyboardHeight}`);
      keyboards.push({theme, width: viewport[0], simulatedHeight:keyboardHeight, composerBottom});
      await ev(`delete visualViewport.height; delete visualViewport.offsetTop; document.querySelector('#input').blur(); visualViewport.dispatchEvent(new Event('resize'))`);
      await wait(`!document.body.hasAttribute('data-web-keyboard') && ${applied} === innerHeight + 'px'`);
      await pane('call');
      await wait(`!!document.querySelector(${JSON.stringify(peerTile)})`);
      await click(peerTile);
      await wait(`!!document.querySelector('.person-dialog .m-person button')`);
      await measure('cartão de pessoa (Call)', ['.m-person input[type=range]', '.m-person button', '.person-dialog [data-close]'], '.person-dialog');
      if (theme === 'resenha') await shot(`pessoa-${viewport[0]}`);
      await click('.m-person button');
      await wait(`!!document.querySelector('.dm-panel #dm-input')`);
      await measure('DM', ['#dm-input', '#dm-compose button', '#dm-favorite', '.dm-panel [data-close]'], '.dm-panel');
      if (theme === 'resenha') await shot(`dm-${viewport[0]}`);
      await back('.dm-panel');
      await measure('call / miniatura da live', ['#cc-mute', '#cc-deafen', '#cc-leave', '#web-audio-options', '#pips [data-full]'], '#call');
      await click('#pips .tile.is-screen');
      await measure('live em foco', ['.focus-main .tile-tools [data-full]'], '.focus-main .tile-tools');
      await click('.focus-main .tile.is-screen');
    }
  }
  peer.close();
  await size(...sizes[1]);
  await cdp('Emulation.setSafeAreaInsetsOverride', {insets:{top:47,right:22,bottom:34,left:22}});
  await pane('sidebar');
  const readSafe = `(() => { const main = document.querySelector('#main'); const nav = document.querySelector('#web-nav');
    return [parseFloat(getComputedStyle(main).paddingTop), parseFloat(getComputedStyle(main).paddingLeft),
      parseFloat(getComputedStyle(main).paddingRight), parseFloat(getComputedStyle(nav).paddingBottom)]; })()`;
  // A emulação atualiza env(safe-area-inset-*) no próximo ciclo do renderer.
  await wait(`${readSafe}.every((n, i) => n >= [47,22,22,34][i])`).catch(() => {});
  const safe = await ev(readSafe);
  if(safe.some((n, i) => n < [47,22,22,34][i])) issues.push(`reservas para recortes/barras: ${safe}`);
  if (process.env.RESENHA_MOBILE_EVIDENCE) fs.writeFileSync(process.env.RESENHA_MOBILE_EVIDENCE, JSON.stringify({samples, keyboards, safe, issues}, null, 2));
  const controls = samples.flatMap(s => s.controls);
  const fields = controls.filter(([, , , font]) => font !== null);
  console.log(`Layout: ${samples.length} telas, ${controls.length} alvos (mín. ${Math.min(...controls.map(([, w, h]) => Math.min(w, h))).toFixed(3)} px), ${fields.length} campos (mín. ${Math.min(...fields.map(([, , , font]) => font))} px), ${samples.filter(s => s.decoration).length} recortes decorativos`);
  assert.equal(issues.length, 0, '\n' + issues.join('\n'));
  assert.ok(samples.some(s => s.theme === 'vidro' && s.decoration), 'a varredura deve conferir o canvas recortado do Vidro');
  console.log('PASS: 6 temas, Sala/Call/Chat/DM/pessoa/anexos/Live, alvos ≥44, campos ≥16, teclado e bordas simulados, Voltar');
}).then(() => finish(0), e => { console.error(e); return finish(1); });

async function finish(code) {
  try {
    win?.destroy();
    if (web?.listening) {
      const closed = new Promise((resolve, reject) => web.close(err => err ? reject(err) : resolve()));
      web.closeAllConnections();
      await closed;
    }
    await server?.close();
  } catch (error) {
    console.error('Falha ao limpar o teste:', error);
    code = 1;
  } finally { app.exit(code); }
}
