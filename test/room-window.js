const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const main=fs.readFileSync(require.resolve('../main.js'),'utf8');
const a=main.indexOf("  win.on('close', (e) => {"),b=main.indexOf('\n  tunnel =',a);
function run({host=null,roomWithPeople=false,quitOnClose=false,quitting=false,TEST_MODE=false,ENABLE_TEST_TRAY=false,trayHintShown=false}={}) {
  const count={quit:0,hide:0,prevent:0,hint:0,save:0}; let close;
  const ctx={win:{on:(event,fn)=>close=fn,hide:()=>count.hide++},host,updateVoice:{roomWithPeople},quitOnClose,quitting,TEST_MODE,ENABLE_TEST_TRAY,trayHintShown,
    IS_MAC:false, ICON:null, saveWindowPrefs:()=>count.save++, app:{quit:()=>count.quit++},
    Notification:class{static isSupported(){return true;} show(){count.hint++;}}};
  vm.runInNewContext(main.slice(a,b),ctx);
  const trigger=()=>close({preventDefault:()=>count.prevent++});
  trigger();return {count,trigger};
}
const host={server:{clientCount:()=>1}};
const local=run({host});
assert.deepEqual(local.count,{quit:0,hide:1,prevent:1,hint:1,save:1},'anfitrião fica na bandeja por padrão');
local.trigger(); assert.equal(local.count.hint,1);
assert.equal(run({host,trayHintShown:true}).count.hint,0,'não repete após reiniciar');
assert.equal(run({roomWithPeople:true}).count.hide,1,'convidado com gente na sala fica na bandeja');
assert.equal(run().count.quit,1,'sair da home vazia encerra');
assert.equal(run({host:{server:{clientCount:()=>0}}}).count.quit,1,'servidor sem participantes encerra');
assert.equal(run({host,quitOnClose:true}).count.quit,1,'preferência encerra mesmo como anfitrião');
assert.equal(run({host,quitting:true}).count.hide,0,'bandeja encerra de verdade');
assert.equal(run({host,TEST_MODE:true}).count.hide,0);
assert.equal(run({host,TEST_MODE:true,ENABLE_TEST_TRAY:true}).count.hide,1);
console.log('PASS: janela, bandeja, aviso único, preferências e perfis isolados');

(async () => {
  const calls = [];
  const ctx = { host: { server: { close: async code => calls.push('servidor:' + code) }, mapper: { close: async () => {} } },
    tunnel: { role: 'host', stop: () => calls.push('túnel') }, updateQuitSafe: false, updateBusy: () => false,
    activeForUpdate: () => ({}), updateManager: { pending: () => false }, app: {
      on: (evt, cb) => ctx.beforeQuit = cb, quit: () => calls.push('sair'),
    } };
  const a = main.indexOf('let quitStopped = false;'), b = main.indexOf("app.on('will-quit'", a);
  const c = main.indexOf('async function stopHost('), d = main.indexOf('// ---------- IPC ----------', c);
  vm.runInNewContext(main.slice(a,b) + main.slice(c,d), ctx);
  ctx.beforeQuit({preventDefault: () => calls.push('aguardar')});
  await new Promise(setImmediate);
  assert.deepEqual(calls, ['aguardar','servidor:4003','túnel','sair'], 'sinal de sucessão sai antes de fechar o túnel');
  console.log('PASS: saída real preserva sinal 4003 e encerra o túnel depois da sala');
})().catch(e => { console.error(e); process.exitCode = 1; });
