// Ciclo de aceitação Windows: só em conta de QA ou com os alvos do Setup livres.
// Uso: node qa-cycle.cjs <pacotes de qa-pack.py> <diretório para o log e prints>
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const {spawn, spawnSync, execFileSync} = require('node:child_process');
const {setTimeout: sleep} = require('node:timers/promises');

const [packages, evidence] = process.argv.slice(2).map(p => path.resolve(p));
assert(process.platform === 'win32' && packages && evidence, 'Informe os pacotes QA e a pasta de evidências no Windows');
fs.mkdirSync(evidence, {recursive:true});
const profile = 'bruna-setup-lanc-2';
const profileArg = '--profile=' + profile;
const programs = path.join(process.env.LOCALAPPDATA,'Programs');
const app = path.join(programs, 'Resenha');
const uninstaller = path.join(programs,'Resenha-Desinstalar.exe');
const data = path.join(process.env.APPDATA,'Resenha-'+profile);
const browserData = path.join(process.env.USERPROFILE,'.resenha-'+profile);
const gate = path.join(data,'qa-hold-ack');
const diag = path.join(data,'capture-diagnostics.jsonl');
const pending = path.join(data,'updates','pending.json');
const cache = path.join(data,'updates','auto-update-failure.json');
const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Resenha';
const cdpPorts = [9421,9424,9425]; // 9424/9425 alternam depois de cada relançamento do updater
const api = 'http://127.0.0.1:9422';
const versions = ['2.5.0','2.5.1'];
const zips = versions.map(v => path.join(packages,v,`Resenha-${v}-Windows-x64.zip`));
const setup = path.join(packages,versions[0],'Resenha-Setup.exe');
const roomName = 'Sala QA do ZIP';
const log = (event,value) => console.log(JSON.stringify({at:new Date().toISOString(),event,value}));
const read = p => JSON.parse(fs.readFileSync(p,'utf8'));
const fromDisk = () => { try { return read(path.join(app,'resources/app/package.json')).version; } catch { return null; } };
const rm = p => fs.rmSync(p,{recursive:true,force:true,maxRetries:20,retryDelay:150});
const ps = code => execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`[Console]::OutputEncoding=[Text.Encoding]::UTF8;${code}`],{encoding:'utf8',windowsHide:true,timeout:15000});
const known = JSON.parse(ps("@{programs=[Environment]::GetFolderPath('Programs');desktop=[Environment]::GetFolderPath('DesktopDirectory')} | ConvertTo-Json -Compress"));
const menu = path.join(known.programs,'Resenha');
const targets = [app,uninstaller,menu,path.join(menu,'Resenha.lnk'),path.join(known.desktop,'Resenha.lnk'),path.join(process.env.USERPROFILE,'Desktop','Resenha.lnk'),data,browserData];
function registry(view) {
  const r=spawnSync('reg.exe',['query',key,`/reg:${view}`],{encoding:'utf8',windowsHide:true,timeout:6000});
  if(r.error) throw r.error;
  return r.status === 0 ? r.stdout.trim() : null;
}
const arp = () => /DisplayVersion\s+REG_SZ\s+(\S+)/i.exec(registry(32)||'')?.[1] ?? null;
const snapshot = () => ({targets:Object.fromEntries(targets.map(p=>[p,fs.existsSync(p)])), registry32:registry(32),registry64:registry(64), programs:fs.readdirSync(programs).sort()});
const listen = (s,port) => new Promise((resolve,reject)=>s.once('error',reject).listen(port,'127.0.0.1',resolve));
const close = s => new Promise(resolve=>s.close(resolve));
async function until(label, fn, ms=30000) {
  const stop=Date.now()+ms;
  while(Date.now()<stop){ const value=await fn(); if(value) return value; await sleep(170); }
  throw Error('Tempo esgotado: '+label);
}
const fetchPages = async () => (await Promise.all(cdpPorts.map(async port=>{try{return await (await fetch(`http://127.0.0.1:${port}/json/list`,{signal:AbortSignal.timeout(900)})).json();}catch{return [];}}))).flat();
const page = async name => (await fetchPages()).find(t=>t.url.endsWith('/'+name+'.html'));
async function command(target,method,params={}) {
  const ws=new WebSocket(target.webSocketDebuggerUrl);
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>finish(Error(method+' timeout')),5000);
    function finish(error,value) {clearTimeout(timeout); ws.close(); error?reject(error):resolve(value);}
    ws.addEventListener('error',()=>finish(Error('CDP desconectado')),{once:true});
    ws.addEventListener('open',()=>ws.send(JSON.stringify({id:1,method,params})),{once:true});
    ws.addEventListener('message',({data})=>{const m=JSON.parse(data);if(m.id===1)finish(m.error&&Error(JSON.stringify(m.error)),m.result);});
  });
}
const js = async (target,expression) => {
  const res=await command(target,'Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(res.exceptionDetails) throw Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  return res.result.value;
};
const image = async (target,name) => fs.writeFileSync(path.join(evidence,name+'.png'),Buffer.from((await command(target,'Page.captureScreenshot',{format:'png'})).data,'base64'));
async function evaluateOn(name,expr) {const target=await page(name);if(target) try{return await js(target,expr);}catch{return undefined;}}
async function appPage() {
  try {
  await until('renderer principal',async()=>{
    if(await evaluateOn('index','!!window.__resenha?.S'))return true;
    await evaluateOn('launcher',`if(document.body.dataset.phase==='hub') document.querySelector('#hub-open').click(); else if(!document.querySelector('#open').hidden)document.querySelector('#open').click();`);
  },45000);
  } catch(error) {
    const pages=await fetchPages(); log('diagnostico-renderer',pages.map(p=>({type:p.type,url:p.url,title:p.title})));
    log('diagnostico-processos',ps(`@(Get-CimInstance Win32_Process -Filter "Name='Resenha.exe'" | Where-Object {$_.CommandLine -like '*${profile}*'} | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine) | ConvertTo-Json -Compress`));
    log('diagnostico-porta',ps(`$c=Get-NetTCPConnection -LocalPort 9421 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess; if($c){$p=Get-CimInstance Win32_Process -Filter "ProcessId=$c"; "$c|$($p.Name)|$($p.ParentProcessId)|$($p.CommandLine)"}`).trim().slice(0,400));
    for(const p of pages) { try { await image(p,'diag-'+path.basename(p.url,'.html')); log('diagnostico-estado',await js(p,'JSON.stringify({ready:document.readyState,hasResenha:typeof window.__resenha,keys:Object.keys(window.__resenha||{}).slice(0,8),phase:document.body?.dataset?.phase})')); } catch(e){ log('diagnostico-falhou',String(e)); } }
    throw error;
  }
  return page('index');
}
function ownProcesses(portable) {
  const raw=ps("@(Get-CimInstance Win32_Process -Filter \"Name='Resenha.exe'\" | Select-Object ProcessId,CommandLine,ExecutablePath) | ConvertTo-Json -Compress").trim();
  return [].concat(raw?JSON.parse(raw):[]).filter(p=>{
    const exe=p.ExecutablePath?.toLowerCase(), cmd=p.CommandLine || '';
    if(!exe)return false;
    if(cmd.includes(profileArg))return [app,portable].some(dir=>exe===path.join(dir,'Resenha.exe').toLowerCase());
    return exe.startsWith(path.join(programs,'.resenha-update-').toLowerCase()) && cmd.includes('--plan') && cmd.includes('plan.json');
  });
}
function killOwned(portable) {
  for(const p of ownProcesses(portable)) {
    log('encerrar-pid-QA',p.ProcessId);
    spawnSync('taskkill.exe',['/PID',String(p.ProcessId),'/T','/F'],{windowsHide:true});
  }
}
async function run(exe,args,cwd,env) {
  const child=spawn(exe,args,{cwd,env,stdio:'ignore', windowsHide:true});
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{child.kill();reject(Error('Tempo esgotado: '+exe));},150000);
    child.once('error',e=>{clearTimeout(timeout);reject(e);});
    child.once('exit',code=>{clearTimeout(timeout);resolve(code);});
  });
}
function start(dir,env) {
  const child=spawn(path.join(dir,'Resenha.exe'),[profileArg,'--remote-debugging-port=9421'],{cwd:dir,env,stdio:'ignore',windowsHide:true});
  child.once('error',e=>log('erro-lancar',String(e))); child.unref();
  log('abriu-pid',{pid:child.pid,dir});
}
const stopApp = async target => {
  void js(target,'setTimeout(()=>window.close(),50)').catch(()=>{});
  await until('fechar app QA',async()=>!(await fetchPages()).length,20000);
  await sleep(800);
};
async function fixtureRoom(target) {
  return js(target,`resenhaNative.rooms.list().then(xs=>xs.filter(x=>x.name===${JSON.stringify(roomName)}).map(({name,code,roomId})=>({name,code,roomId})))`);
}

async function main(){
  const before=snapshot(); log('antes',before);
  assert(!Object.values(before.targets).some(Boolean) && before.registry32===null && before.registry64===null && !before.programs.some(n=>n.startsWith('.resenha-update-')||n.startsWith('.resenha-backup-')),'Colisão: não mexeu na instalação');
  for(const port of [9421,9422,9423,9424,9425]) {const probe=net.createServer();await listen(probe,port);await close(probe);}
  const working=fs.mkdtempSync(path.join(evidence,'.ciclo-'));
  const portable=path.join(working,'Resenha');
  const env={...process.env,TMP:working,TEMP:working}; delete env.ELECTRON_RUN_AS_NODE;
  const sums=path.join(packages,versions[1],'SHA256SUMS.txt');
  const size=fs.statSync(zips[1]).size;
  const release={tag_name:'v2.5.1',html_url:api,assets:[{name:path.basename(zips[1]),browser_download_url:api+'/zip',size},{name:'SHA256SUMS.txt',browser_download_url:api+'/sums'}]};
  let offer=false;
  const srv=http.createServer((req,res)=>{
    const file={'/zip':zips[1],'/sums':sums}[req.url];
    log('HTTP',{path:req.url,oferta:offer,agent:req.headers['user-agent'],bytes:file&&fs.statSync(file).size});
    if(req.url==='/api') res.end(JSON.stringify(offer?[release]:[]));
    else if(file){res.setHeader('Content-Length',fs.statSync(file).size);fs.createReadStream(file).pipe(res);}
    else {res.statusCode=404;res.end();}
  });
  const plans=[];
  const diagnostics = () => fs.readFileSync(diag,'utf8').trim().split(/\r?\n/).map(s=>JSON.parse(s));
  const rendererVersion = t => js(t,'resenhaNative.version()');
  try {
    await listen(srv,9422);
    assert.equal(await run(process.env.QA_PYTHON || 'python3',['-m','zipfile','-e',zips[0],working],working,env),0);
    start(portable,env);
    let index=await appPage();
    assert.equal(await rendererVersion(index),versions[0]);
    await js(index,`const name=document.querySelector('#home-name'); name.value='Bruna QA'; name.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#btn-create-toggle').click(); document.querySelector('#host-name').value=${JSON.stringify(roomName)}; document.querySelector('#host-port').value='9423'; document.querySelector('#btn-host').click()`);
    const room=await until('sala do ZIP salva',async()=> (await fixtureRoom(index))[0],35000);
    log('ZIP-sala-criada',room);
    await image(index,'03-01-ZIP-sala');
    await stopApp(index);
    assert.equal(arp(),null);
    assert.equal(await run(setup,['/S'],working,env),0);
    assert.equal(arp(),versions[0]);
    assert.equal(fromDisk(),versions[0]);
    start(app,env);
    const hub=await until('sala no Hub instalado',async()=>{if(await evaluateOn('launcher',`document.querySelector('#rooms')?.textContent.includes(${JSON.stringify(roomName)})`))return page('launcher');});
    await image(hub,'03-02-sala-no-Setup');
    index=await appPage();
    assert.deepEqual((await fixtureRoom(index))[0],room);
    log('Setup-mesma-sala',{room,registry:arp()});
    async function stage(target){
      offer=true;
      assert.equal((await js(target,'resenhaNative.checkUpdate(true)')).version,versions[1]);
      await until('ZIP preparado',async()=> (await js(target,'resenhaNative.updateStatus()')).phase==='ready',120000);
      const plan=read(read(pending).plan);
      assert.equal(plan.target,app); plans.push(plan);
      return plan;
    }
    async function restart(target){
      await js(target,'setTimeout(()=>resenhaNative.restartUpdate(),200)');
      // O ajudante só troca a pasta depois que o processo de origem terminou.
      let lastTrace=0;
      await until('pasta nova no lugar',()=>{
        if(Date.now()-lastTrace>4000){lastTrace=Date.now();log('trace-restart',{disco:fromDisk(),listener:ps(`$c=Get-NetTCPConnection -LocalPort 9421 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess; if($c){$p=Get-CimInstance Win32_Process -Filter "ProcessId=$c"; "$c|$($p.Name)|$($p.ParentProcessId)|$($p.CommandLine)"}`).trim().slice(0,300),proc:ownProcesses(portable).map(p=>[p.ProcessId,p.ParentProcessId])});}
        return fromDisk()===versions[1];
      },100000);
      return appPage();
    }
    fs.writeFileSync(gate,'QA: não confirma até remover este arquivo');
    const failed=await stage(index);
    index=await restart(index);
    assert.equal(await rendererVersion(index),versions[1]);
    assert.equal(arp(),versions[0]);
    assert(!fs.existsSync(failed.ready));
    await until('rollback sem ACK',()=>fs.existsSync(cache)&&read(cache).reason==='rollback',85000);
    assert.equal(arp(),versions[0]); assert.equal(fromDisk(),versions[0]);
    index=await appPage();
    assert.equal(await rendererVersion(index),versions[0]);
    assert.deepEqual((await fixtureRoom(index))[0],room);
    log('rollback-real-sem-ACK',{registry:arp(),executavel:fromDisk(),room});
    await image(index,'03-03-rollback');
    fs.rmSync(cache); // só a fixture: permite nova tentativa deliberada da mesma versão
    const observedAfter = new Date().toISOString();
    const ok=await stage(index);
    index=await restart(index);
    assert.equal(await rendererVersion(index),versions[1]);
    const blocked=await until('renderer esperando ACK',()=>diagnostics().find(e=>e.event==='qa-renderer-waiting-to-ack'&&e.pid!==undefined&&e.at>=observedAfter));
    assert.equal(arp(),versions[0]); assert(!fs.existsSync(ok.ready));
    log('antes-do-ACK',{registry:arp(),renderer:await rendererVersion(index),ready:fs.existsSync(ok.ready),pid:blocked.pid});
    fs.rmSync(gate);
    const ack=await until('marcador ACK',()=>fs.existsSync(ok.ready)&&read(ok.ready));
    await until('HKCU atualizado',()=>arp()===versions[1]);
    assert.equal(ack.version,versions[1]); assert.equal(ack.id,ok.id);
    assert.deepEqual((await fixtureRoom(index))[0],room);
    log('depois-do-ACK',{ack,registry:arp(),room});
    await image(index,'03-04-sala-atualizada');
    await until('staging e backup recolhidos',()=>!fs.existsSync(ok.root)&&!fs.existsSync(ok.backup),40000);
    await stopApp(index);
    assert.equal(await run(uninstaller,['/S'],working,env),0);
    await until('desinstalado',()=>!fs.existsSync(uninstaller)&&!fs.existsSync(app)&&arp()===null);
    assert(fs.existsSync(data)); assert(fs.existsSync(path.join(portable,'Resenha.exe')));
    log('desinstalou-mantendo-dados-e-ZIP',true);
  } finally {
    await close(srv);
    killOwned(portable);
    if(fs.existsSync(uninstaller)&&registry(32)) {
      await run(uninstaller,['/S'],working,env);
      await until('desinstalação de contingência',()=>!fs.existsSync(uninstaller)&&arp()===null,25000);
    }
    if(fs.existsSync(diag))fs.copyFileSync(diag,path.join(evidence,'03-updater.jsonl'));
    for(const p of plans){ if(p.target===app&&/^[0-9a-f-]{36}$/.test(p.id)){rm(path.join(programs,'.resenha-update-'+p.id));rm(path.join(programs,'.resenha-backup-'+p.id));} }
    for(const dir of [data,browserData,working])rm(dir);
    const after=snapshot();log('depois',after);assert.deepEqual(after,before);
    for(const port of [9421,9422,9423,9424,9425]){const probe=net.createServer();await listen(probe,port);await close(probe);}
    log('estado-inicial-restaurado',true);
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
