// Abre o Resenha.app num Mac com um perfil de teste, cria uma sala, entra na call e confere o básico.
// Uso: node tools/release/mac/abrir-no-mac.mjs /Applications/Resenha.app <pasta-dos-prints>
// Microfone e câmera são simulados pelo Chromium: isto não testa as permissões do macOS.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
const [,, bundle, out = 'prints'] = process.argv, port = 9333; fs.mkdirSync(out, { recursive: true });
const data = path.join(os.homedir(), 'Library/Application Support/Resenha-ci'); fs.rmSync(data, { recursive: true, force: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), problems = [], errors = [], start = Date.now();
const log = fs.openSync(path.join(out, 'app.log'), 'w');
const app = spawn(path.join(bundle, 'Contents/MacOS/Resenha'), ['--profile=ci', '--remote-debugging-port=' + port, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], { stdio: ['ignore', log, log] });
let exit = null; app.on('exit', (code, signal) => { exit = `código ${code}, sinal ${signal}`; });
const check = (ok, name, extra = '') => { console.log(`${ok ? 'ok   ' : 'FALHA'} ${name} ${extra}`); if (!ok) problems.push(name); };
const desktop = (name) => { try { execFileSync('screencapture', ['-x', path.join(out, name + '.png')], { timeout: 10000 }); } catch (e) { console.log('sem print da área de trabalho:', e.message); } };
try {
  let page; for (let i = 0; i < 300 && !page && !exit; i++) { try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.url.includes('index.html')); } catch {} if (!page) await wait(100); }
  check(!!page, 'a janela abriu', exit ? `(o app fechou: ${exit})` : `em ${Date.now() - start} ms`);
  if (page) {
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
    let id = 0; const pend = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value || a.description).join(' '));
      pend.get(m.id)?.(m); };
    const cmd = (method, params = {}) => new Promise((r) => { pend.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
    const ev = async (expression) => { const m = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (m.result?.exceptionDetails) errors.push('teste: ' + m.result.exceptionDetails.exception?.description); return m.result?.result?.value; };
    const shot = async (name) => { const m = await cmd('Page.captureScreenshot', { format: 'png' }); if (m.result?.data) fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(m.result.data, 'base64')); };
    const until = (cond, ms) => ev(`(async()=>{const t=Date.now();while(!(${cond})&&Date.now()-t<${ms})await new Promise(r=>setTimeout(r,100));return !!(${cond})})()`);
    await cmd('Runtime.enable'); await wait(2500); await shot('1-primeira-vez'); desktop('1-area-de-trabalho');
    await ev(`localStorage.setItem('resenha.profile',JSON.stringify({name:'Teste',color:'#e8894a'}));localStorage.setItem('resenha.settings',JSON.stringify({perfTelemetry:false}));localStorage.setItem('resenha.micCheckSeen','true');location.reload()`);
    await wait(3000); await shot('2-inicio');
    console.log('info:', JSON.stringify(await ev(`({versao:document.querySelector('#home-version')?.textContent,plataforma:window.resenhaNative?.platform,botoesProprios:getComputedStyle(document.querySelector('#win-controls')).display,barra:document.querySelector('#titlebar').getBoundingClientRect().toJSON(),logo:document.querySelector('.home-logo').getBoundingClientRect().toJSON()})`)));
    await ev(`(()=>{document.querySelector('#btn-create-toggle').click();document.querySelector('#host-name').value='Sala do Mac';document.querySelector('#btn-host').click()})()`);
    check(await until(`!document.querySelector('#main').classList.contains('hidden')`, 20000), 'criou a sala'); await wait(1500); await shot('3-sala');
    await ev(`document.querySelectorAll('#modal-root .overlay').forEach(x=>x.remove());document.querySelector('.vc-card .vc-join')?.click()`);
    check(await until(`/Na call/.test(document.querySelector('#up-sub').textContent)`, 15000), 'entrou na call'); await wait(1500); await shot('4-call'); desktop('4-area-de-trabalho');
    console.log('cabeçalho da sala:', JSON.stringify(await ev(`['#room-header','#side-home','#sidebar'].map(s=>[s,document.querySelector(s)?.getBoundingClientRect().toJSON()])`)));
    if (await ev(`!!document.querySelector('#cc-camera')`)) {
      await ev(`document.querySelector('#cc-camera').click()`);
      const ligou = await until(`[...document.querySelectorAll('.tile.has-camera video')].some(v=>v.videoWidth>0)`, 10000);
      // O macOS pergunta se o app pode usar a câmera e, no servidor de teste, ninguém clica em Permitir. Pedido parado e sem erro na tela é o certo.
      const pedido = await ev(`Promise.race([window.resenhaNative.askCamera(),new Promise(r=>setTimeout(()=>r('esperando'),2000))])`);
      const erro = await ev(`document.querySelector('#toasts').innerText.trim()`);
      if (!ligou && pedido === 'esperando' && !/c[âa]mera/i.test(erro)) check(true, 'o macOS está pedindo a permissão da câmera', '(vídeo não testado: ninguém para clicar em Permitir)');
      else check(ligou, 'ligou a câmera', `pedido: ${pedido} ${erro}`);
      await wait(800); await shot('5-camera'); desktop('5-area-de-trabalho');
    }
    console.log('telas e janelas para transmitir:', await ev(`window.resenhaNative.screenSources().then(l=>l.length).catch(e=>'erro: '+e.message)`));
    // As bolinhas do Mac são do sistema e só aparecem no print da área de trabalho. Nada clicável pode ficar embaixo delas (10–62 × 8–20).
    for (const tema of ['pipoca', 'musgo', 'petroleo', 'vinho', 'marinho', 'cacau', 'lona', 'marmore', 'gelo']) {
      await ev(`window.applyTheme('resenha','${tema}')`); await wait(1200); desktop('tema-' + tema);
      const debaixo = await ev(`[...document.querySelectorAll('#main button')].filter(b=>{const r=b.getBoundingClientRect();return r.width&&r.left<64&&r.right>10&&r.top<22&&r.bottom>6&&b.checkVisibility()}).map(b=>b.id||b.className).join(', ')`);
      if (debaixo && process.env.SO_AVISAR_VISUAL) console.log(`aviso: embaixo das bolinhas no tema ${tema}: ${debaixo}`);
      else check(!debaixo, `bolinhas livres no tema ${tema}`, debaixo);
    }
    ws.close();
  }
  const crashes = path.join(os.homedir(), 'Library/Logs/DiagnosticReports');
  const reports = fs.existsSync(crashes) ? fs.readdirSync(crashes).filter((f) => /Resenha/i.test(f)) : [];
  for (const f of reports) fs.copyFileSync(path.join(crashes, f), path.join(out, f));
  check(!reports.length, 'sem relatório de falha do macOS', reports.join(', '));
  check(!errors.length, 'sem erro no console', '\n' + errors.join('\n'));
  // Fechar pelo sistema, como o Cmd+Q: o app precisa sair sozinho.
  if (exit === null) { app.kill('SIGTERM'); for (let i = 0; i < 80 && exit === null; i++) await wait(100); check(exit !== null, 'fechou sozinho', exit || ''); }
} finally { if (exit === null) app.kill('SIGKILL'); await wait(500); fs.rmSync(data, { recursive: true, force: true }); }
console.log('--- fim do log do app\n' + fs.readFileSync(path.join(out, 'app.log'), 'utf8').split('\n').slice(-40).join('\n'));
if (problems.length) { console.log('Problemas: ' + problems.join('; ')); process.exit(1); }
