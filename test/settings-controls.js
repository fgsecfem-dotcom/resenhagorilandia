// Confere os IDs dos controles das Configurações (PC e PWA) contra test/fixtures/settings-controls.json. Sobem o Electron e o PWA em portas livres.
const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const root = process.cwd(), localRequire = createRequire(path.join(root,'package.json'));
const electron = localRequire('electron');
const phase = 'ids';
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'config-cdp-'));
const profile = `config-cdp-${process.pid}`;
const env = { ...process.env, APPDATA:tmp, XDG_CONFIG_HOME:tmp }; delete env.ELECTRON_RUN_AS_NODE;
const net = require('node:net');
const freePort = () => new Promise((r,e)=>{const s=net.createServer().once('error',e).listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
let PD, PW, PP;
const children = [], sockets = [];
const pause = ms => new Promise(r => setTimeout(r,ms));
const controls = `e => [...e.querySelectorAll('button,input,select,textarea,summary')].filter(x=>!x.matches('[data-t],[data-settings-back]')).map(x=>x.id || ['theme','web-theme','palette','app-icon','fx','c','nfx','i','close'].map(k=>x.hasAttribute('data-'+k)?(k==='c' ? x.parentElement.id+'/' : '')+k+':'+x.getAttribute('data-'+k):'').find(Boolean) || (x.matches('summary')?'summary:'+x.textContent.trim():'' )).filter(Boolean).sort()`;
const themes = ['pipoca','gelo'];
function launch(args) {
  const child = spawn(electron, process.env.FOTOS_ISOLADO ? ["--no-sandbox","--disable-gpu", ...args] : args, { cwd:root, env, stdio:['ignore','ignore','inherit'] });
  children.push(child); child.finished = new Promise(r=>child.once('exit',r)); return child;
}
async function wait(f) {
  for (let i=0;i<150;i++) { const v=await f().catch(()=>null); if(v) return v; await pause(60); }
  throw Error('Tempo esgotado: '+f);
}
async function attach(port, scheme) {
  const target = await wait(async()=> (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t=>t.url.startsWith(scheme)));
  const ws = new WebSocket(target.webSocketDebuggerUrl); sockets.push(ws);
  await new Promise((r,e)=>{ws.onopen=r;ws.onerror=e;});
  const pending = new Map(); let id=0;
  ws.onmessage = ({data}) => {const m=JSON.parse(data);if(m.id) {const p=pending.get(m.id); pending.delete(m.id); m.error?p?.reject(Error(JSON.stringify(m.error))):p?.resolve(m.result);}};
  const command = (method,params={}) => new Promise((resolve,reject)=>{const i=++id; pending.set(i,{resolve,reject});ws.send(JSON.stringify({id:i,method,params}));});
  const run = async expression => {const r=await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
  const size=async(width,height,mobile)=>{
    await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
    if(mobile) { await command('Emulation.setTouchEmulationEnabled',{enabled:true}); await command('Emulation.setUserAgentOverride',{userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'}); }
  };
  const shot=async name=>{return; const d=await command('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,fromSurface:true});fs.writeFileSync(path.join(out,name+'.png'),Buffer.from(d.data,'base64'));};
  const click=s=>run(`document.querySelector(${JSON.stringify(s)}).click()`);
  const key=async k=>{const code=k==='Tab'?9:k==='ArrowDown'?40:k==='ArrowUp'?38:k==='Escape'?27:0; for(const type of ['keyDown','keyUp']) await command('Input.dispatchKeyEvent',{type,key:k,code:k,windowsVirtualKeyCode:code});};
  return {run,command,size,shot,click,key};
}
let web;
async function main() {
  
  [PD, PW, PP] = [await freePort(), await freePort(), await freePort()];
  const fixtures = {};
  const isolate = path.join(tmp,'isolate.cjs');
  fs.writeFileSync(isolate,"require('electron').app.setPath('appData',process.env.APPDATA)");
  const desktop = launch(['-r',isolate,`--user-data-dir=${path.join(tmp,'desktop')}`,root, `--profile=${profile}`, '--remote-debugging-port='+PD]);
  const d = await attach(PD, 'file:');
  await wait(()=>d.run('!!window.__resenha'));
  await d.run(`localStorage.setItem('resenha.profile',JSON.stringify({name:'Lia', color:'#d9703f'}));`);
  await d.command('Page.reload'); await wait(()=>d.run("!!window.__resenha && document.querySelector('#home-name')?.value === 'Lia'"));
  const modal = '.overlay:not([inert]) > .settings-dialog';
  await d.size(1366,800,false);
  await d.run(`__resenha.openSettings()`);
  await wait(()=>d.run(`!!document.querySelector('${modal} #st-in')`));
  const desktopSections = await d.run(`[...document.querySelectorAll('${modal} [data-t]')].map(x=>x.dataset.t)`);
  fixtures.desktop = await d.run(`Object.fromEntries([...document.querySelectorAll('${modal} [data-p]')].map(x=>[x.dataset.p,(${controls})(x)]).concat([['rodape',(${controls})(document.querySelector('${modal} footer')).filter(x=>!x.startsWith('close:'))]]))`);
  {
    const stable = await d.run(`(() => {const current=document.querySelector('[aria-current=page]');return !!current && current.dataset.t==='voz' && document.querySelector('.settings-card')!==null;})()`);
    assert.ok(stable,'Voz deve abrir no padrão compartilhado, com item atual e cartão');
    await d.key('Tab');
    const focused = await d.run(`document.activeElement.dataset.t`);
    assert.equal(focused,'voz','Tab deve entrar pelo item atual');
    await d.key('ArrowDown');
    assert.equal(await d.run(`document.activeElement.dataset.t`),'filtros');
    assert.equal(await d.run(`document.querySelector('[aria-current=page]').dataset.t`),'filtros');
    assert.equal(await d.run(`document.activeElement.matches(':focus-visible')`),true);
  }
  await pause(400); const layout = [];
  for(const [width,height] of [[980,600],[1400,860]]) {
    await d.size(width,height,false); await wait(()=>d.run(`innerWidth===${width} && innerHeight===${height}`));
    for(const theme of phase==='antes'?['resenha']:themes) {
      await d.run(`applyTheme('resenha','${theme}')`);
      let frame;
      for(const tab of desktopSections) {
        await d.click(`#st-tab-${tab}`); await pause(frame ? 185 : 700);
        if(phase!=='antes') {
          const v=await d.run(`(() => {const modal=document.querySelector('${modal}'); const m=modal.getBoundingClientRect(); const b=modal.querySelector('.body'); const n=modal.querySelector('[role=tablist]').getBoundingClientRect();const panel=modal.querySelector('[data-p=${tab}]');return {frame:[m.x,m.y,m.width,m.height,n.x,n.y,n.width,n.height],overflow:b.scrollWidth-b.clientWidth,heading:modal.querySelector('#st-title').textContent,grouped:!!panel.querySelector('.settings-card'),active:modal.querySelector('[aria-current=page]').dataset.t};})()`);
          frame ??= v.frame; assert.deepEqual(v.frame,frame,`${theme} ${tab}: modal/menu não podem mudar de lugar`); assert.ok(v.overflow<=1,JSON.stringify(v)); assert.ok(v.grouped); assert.equal(v.active,tab);
          layout.push({theme,width,height,tab,...v});
        }
        await d.shot(`${width}x${height}-${theme}-${tab}`);
      }
    }
  }
  if(phase!=='antes') {
    await d.click('#st-tab-voz');
    assert.equal(await d.run(`document.querySelector('#st-thr').disabled`),true);
    await d.click('#st-ai'); assert.equal(await d.run(`document.querySelector('#st-noise-mode').disabled`),true);
    await d.click('#st-auto'); assert.equal(await d.run(`document.querySelector('#st-thr').disabled`),false);
    await d.click('#st-tab-filtros'); assert.equal(await d.run(`document.querySelector('#st-semis').disabled`),true);
    await d.click('[data-fx=custom]'); assert.equal(await d.run(`document.querySelector('#st-semis').disabled`),false);
    await d.run(`document.querySelector('#st-updates').focus()`);
    await d.click('#st-updates'); await wait(()=>d.run(`!!document.querySelector('#update-check')`));
    await d.key('Escape'); await wait(()=>d.run(`!document.querySelector('.overlay:not([inert]) #update-check')`));
    assert.equal(await d.run(`document.activeElement.id`),'st-updates');
  }
  desktop.kill(); await desktop.finished;
  const build = path.join(tmp,'pwa');
  const builder = launch([`--user-data-dir=${path.join(tmp,'build-profile')}`,path.join(root,'pwa/build-pwa.js'),build]);
  assert.equal(await builder.finished,0);
  web=http.createServer((req,res)=>{
    const file=path.resolve(build, new URL(req.url,'http://localhost').pathname.slice(1)||'index.html');
    if(!file.startsWith(build+path.sep))return res.writeHead(404).end();
    const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png','.woff2':'font/woff2','.wasm':'application/wasm','.webmanifest':'application/manifest+json'};
    fs.readFile(file,(e,b)=>e?res.writeHead(404).end():res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'}).end(b));
  });
  await new Promise((r,e)=>web.once('error',e).listen(PW,'127.0.0.1',r));
  const runner=path.join(tmp,'pwa-runner.cjs');
  fs.writeFileSync(runner,`const {app,BrowserWindow}=require('electron'); app.whenReady().then(()=>{const window=new BrowserWindow({show:false,webPreferences:{offscreen:true,backgroundThrottling:false}});window.loadURL('http://127.0.0.1:${PW}');});`);
  launch([`--user-data-dir=${path.join(tmp,'pwa-profile')}`,'--remote-debugging-port='+PP,runner]);
  const p = await attach(PP,'http:');
  await p.size(390,844,true); await wait(()=>p.run('!!window.__resenha && !!window.ResenhaInstall && innerWidth === 390 && innerHeight === 844'));
  await p.run(`localStorage.setItem('resenha.profile',JSON.stringify({name:'Lia',color:'#d9703f'}));`);
  await p.command('Page.reload'); await wait(()=>p.run('!!window.__resenha && !!window.ResenhaInstall'));
  await wait(()=>p.run("!!window.__resenha && document.querySelector('#home-name')?.value === 'Lia'")); await p.run(`__resenha.openSettings()`);
  const sheet = '.overlay:not([inert]) > .web-settings';
  await wait(()=>p.run(`!!document.querySelector('${sheet}')`));
  fixtures.pwa = await p.run(`(${controls})(document.querySelector('${sheet}')).filter(x=>!x.startsWith('close:'))`);
  if(phase==='antes') await p.shot('390x844-resenha-pwa');
  else {
    for(const theme of themes) {
      await p.run(`applyTheme('resenha','${theme}')`); await pause(170);
      assert.ok(await p.run(`!!document.querySelector('${sheet} .settings-nav').getClientRects().length`));
      await p.shot(`390x844-${theme}-menu`);
      const tabs=await p.run(`[...document.querySelectorAll('${sheet} [data-t]')].map(x=>x.dataset.t)`);
      for(const tab of tabs) {
        await p.click(`#st-tab-${tab}`); await pause(170);
        const v=await p.run(`(() => {const root=document.querySelector('${sheet}');const panel=root.querySelector('[data-p=${tab}]');const box=root.querySelector('.body');const targets=[...root.querySelectorAll('button,summary,input,select,textarea')].filter(x=>!x.disabled&&x.getClientRects().length);return {title:root.querySelector('#st-title').textContent,menuHidden:!root.querySelector('.settings-nav').getClientRects().length,grouped:!!panel.querySelector('.settings-card'),overflow:box.scrollWidth-box.clientWidth,undersize:targets.filter(x=>x.offsetWidth<44||x.offsetHeight<44).map(x=>x.id||x.dataset.palette||x.textContent.trim()),smallFields:targets.filter(x=>x.matches('input,select,textarea')&&parseFloat(getComputedStyle(x).fontSize)<16).map(x=>x.id)};})()`);
        assert.ok(v.menuHidden && v.grouped && v.overflow<=1,JSON.stringify(v));assert.deepEqual(v.undersize,[]);assert.deepEqual(v.smallFields,[]);
        layout.push({theme,width:390,height:844,tab,...v});
        await p.shot(`390x844-${theme}-${tab}`);
        await p.click('[data-settings-back]');
        assert.equal(await p.run(`document.activeElement.dataset.t`),tab);
      }
    }
  }
  const expected=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures','settings-controls.json'),'utf8'));
  assert.deepEqual(fixtures,expected,'Controles não podem sumir nem trocar de ID (atualize test/fixtures/settings-controls.json só se a mudança for intencional)');
  console.log('settings-controls PASS',JSON.stringify({desktop:desktopSections,pwa:fixtures.pwa.length}));
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
  for(const ws of sockets) ws.close();
  for(const child of children) if(child.exitCode===null && child.signalCode===null)child.kill();
  await Promise.all(children.map(c=>c.finished));
  web?.closeAllConnections();web?.close();
  for(const p of [tmp]) {
    try{fs.rmSync(p,{recursive:true,force:true,maxRetries:20,retryDelay:100});}catch(e){console.error(e);process.exitCode=1;}
  }
});
