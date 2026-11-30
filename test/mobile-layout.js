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
    const child = spawnSync(require('electron'), [`--user-data-dir=${path.join(dir, 'chromium')}`, ...args], { env, stdio: 'inherit', timeout: 60_000 });
    if (child.error) throw child.error;
    return child.status ?? 1;
  };
  try {
    process.exitCode = run(path.resolve(__dirname, '../pwa/build-pwa.js'), path.join(dir, 'pwa')) || run(__filename, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  return;
}
const { app, BrowserWindow } = require('electron');
const { createServer } = require('../server');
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
const types = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json',
  '.webmanifest':'application/manifest+json', '.wasm':'application/wasm', '.png':'image/png', '.woff2':'font/woff2' };
let mobileResponse = null;

async function serveBuild() {
  const root = path.join(dir, 'pwa');
  web = http.createServer(async (req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
    const file = path.resolve(root, name);
    if (!file.startsWith(root + path.sep)) { res.writeHead(404).end(); return; }
    if (name === 'mobile.js' && mobileResponse && !await mobileResponse) { res.writeHead(404).end(); return; }
    try {
      const body = await fs.promises.readFile(file);
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve, reject) => web.once('error', reject).listen(Number(process.env.RESENHA_MOBILE_WEB_PORT) || 0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${web.address().port}`;
}

async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => probe.once('error', reject).listen(0, '127.0.0.1', resolve));
  const {port} = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

app.whenReady().then(async () => {
  const port = Number(process.env.RESENHA_MOBILE_ROOM_PORT) || await freePort();
  server = createServer({ port, code: invite, roomName: 'Sala de teste', dataDir: path.join(dir, 'room'), log() {} });
  await server.listen();
  const origin = await serveBuild();
  win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  await win.loadURL('about:blank');
  const wc = win.webContents;
  wc.debugger.attach();
  const cdp = (method, args) => wc.debugger.sendCommand(method, args);
  const ev = async expression => {
    const r = await cdp('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true, userGesture:true});
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const wait = async js => {
    for(let i = 0; i < 100; i++){ if(await ev(js)) return; await delay(30); }
    throw Error('Tempo esgotado: ' + js);
  };
  const click = selector => ev(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const size = async (width, height, userAgent) => {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true,
      screenOrientation: { type: width > height ? 'landscapePrimary' : 'portraitPrimary', angle: width > height ? 90 : 0 } });
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await cdp('Emulation.setUserAgentOverride', { userAgent });
    await ev('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  };
  const issues = [];
  async function measure(screen, selectors) {
    const report = await ev(`(${function(selectors){
      const root = document.documentElement;
      return { width: innerWidth, overflow: Math.max(root.scrollWidth, document.body.scrollWidth),
        controls: selectors.map(selector => {
          const el = document.querySelector(selector), r = el?.getBoundingClientRect();
          return [selector, r?.width || 0, r?.height || 0,
            el?.matches('input,textarea,select') ? parseFloat(getComputedStyle(el).fontSize) : 16];
        }) };
    }})(${JSON.stringify(selectors)})`);
    if(report.overflow !== report.width) issues.push(`${screen} @${report.width}: overflow ${report.overflow}`);
    for(const [sel, w, h, font] of report.controls) {
      if(w < 44 || h < 44) issues.push(`${screen} @${report.width}: ${sel} ${w}×${h} <44`);
      if(font < 16) issues.push(`${screen} @${report.width}: ${sel} fonte ${font}px <16`);
    }
  }

  // Só a descoberta externa é substituída: mesmo build, e HTTP/WS reais da sala local.
  await win.loadURL(origin);
  await cdp('Page.enable');
  await cdp('Network.enable');
  await cdp('Network.setBypassServiceWorker', { bypass: true });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `
    localStorage.setItem('resenha.profile', JSON.stringify({name:'Layout',color:'#935536'}));
    window.qaInviteTouches = 0;
    document.addEventListener('touchend', e => { if (e.isTrusted && e.target.id === 'btn-join') window.qaInviteTouches++; }, true);
    Object.defineProperty(window, 'RESENHA_PWA', { configurable:true, set(pwa) {
      Object.defineProperty(window, 'RESENHA_PWA', { value: Object.assign(pwa, {
        base: 'http://127.0.0.1:${port}',
        connect: async code => { if (code !== '${invite}') throw Error('notfound'); },
        http: async ({path}) => ({body: await (await fetch('http://127.0.0.1:${port}' + path)).arrayBuffer()}),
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
  };
  const link = `${origin}/#${invite}`;
  await size(...sizes[1]);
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
  for(const viewport of sizes) {
    await size(...viewport);
    await measure('entrada', ['#home-name', '#home-color', '#btn-join']);
  }
  await size(...sizes[0]);
  await click('#home-profile-d summary');
  await enter(link);
  await joinedInvite();
  await ev(`document.querySelectorAll('.first-tip button').forEach(b => b.click())`);
  for(const viewport of sizes) {
    await size(...viewport);
    await click('#web-nav [data-mobile-pane=sidebar]');
    await measure('sala', ['#room-header', '#btn-settings', '#web-nav [data-mobile-pane=sidebar]']);
    await click('#web-nav [data-mobile-pane=chat]');
    await measure('chat', ['#input', '#btn-send', '#btn-attach', '.right-nav [data-right=dm]']);
    await click('#web-nav [data-mobile-pane=call]');
    await measure('call', ['.vc-join', '#web-nav [data-mobile-pane=call]']);
  }
  await size(...sizes[1]);
  await click('#web-nav [data-mobile-pane=call]');
  await click('.vc-join');
  await wait('window.__resenha.V.joined');
  await measure('call ativa', ['#cc-mute', '#cc-deafen', '#cc-leave', '#web-audio-options']);
  await click('#web-nav [data-mobile-pane=chat]');
  await ev(`document.querySelector('#input').value = 'Texto comprido para conferir o botão de opções sem ficar em cima das palavras.'; window.__resenha.sendMessage()`);
  await wait(`!!document.querySelector('.msg.mine .msg-web-menu')`);
  await measure('opções da mensagem', ['.msg.mine .msg-web-menu']);
  const overlap = await ev(`(() => {
    const row = document.querySelector('.msg.mine');
    return row.querySelector('.text').getBoundingClientRect().right > row.querySelector('.msg-web-menu').getBoundingClientRect().left;
  })()`);
  if(overlap) issues.push('as opções da mensagem sobrepõem o texto');
  await ev(`(() => {
    document.querySelector('#input').focus();
    Object.defineProperty(visualViewport, 'height', { configurable:true, value:510 });
    visualViewport.dispatchEvent(new Event('resize'));
  })()`);
  await wait(`document.body.hasAttribute('data-web-keyboard')`);
  const composerBottom = await ev(`document.querySelector('#composer').getBoundingClientRect().bottom`);
  if(composerBottom > 510 || composerBottom < 470) issues.push(`compartimento de mensagem fora da área útil: ${composerBottom}`);
  await ev(`delete visualViewport.height; document.querySelector('#input').blur(); visualViewport.dispatchEvent(new Event('resize'))`);
  await wait(`!document.body.hasAttribute('data-web-keyboard')`);
  await cdp('Emulation.setSafeAreaInsetsOverride', {insets:{top:47,right:22,bottom:34,left:22}});
  await click('#web-nav [data-mobile-pane=sidebar]');
  const safe = await ev(`(() => { const main = document.querySelector('#main'); const nav = document.querySelector('#web-nav');
    return [parseFloat(getComputedStyle(main).paddingTop), parseFloat(getComputedStyle(main).paddingLeft),
      parseFloat(getComputedStyle(main).paddingRight), parseFloat(getComputedStyle(nav).paddingBottom)]; })()`);
  if(safe.some((n, i) => n < [47,22,22,34][i])) issues.push(`reservas para recortes/barras: ${safe}`);
  await click('#btn-settings');
  await delay(300);
  await measure('configurações', ['#web-name', '#web-color', '#modal-root .modal [data-close]']);
  await ev('history.back()');
  try { await wait(`!document.querySelector('#modal-root .overlay:not([inert])') && !!window.__resenha?.S.myId`); }
  catch { issues.push('Voltar não fechou Configurações sem sair da sala'); }
  assert.deepEqual(issues, []);
  console.log('PASS: entrada, sala, chat, call, configurações: sem overflow, alvos ≥44, campos ≥16, reservas de borda e Voltar');
}).then(() => finish(0), e => { console.error(e); return finish(1); });

async function finish(code) {
  win?.destroy();
  web?.closeAllConnections();
  web?.close();
  await server?.close();
  app.exit(code);
}
