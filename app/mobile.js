// Uma só entrada no histórico para as camadas da sala: Voltar fecha a primeira da pilha.
function mobileLayers() {
 const key = 'resenhaMobileLayer';
 const layers = [];
 let leaving = false, popping = false;
 const marked = () => history.state?.[key] === true;
 const arm = () => { if (layers.length && !marked() && !leaving) history.pushState({ ...history.state, [key]: true }, ''); };
 // Depois de recarregar não existem mais camadas, ainda que a entrada anterior as tivesse.
 if (marked()) history.replaceState({ ...history.state, [key]: false }, '');
 addEventListener('popstate', () => {
  if (leaving) { leaving = false; arm(); return; }
  if (marked()) { if (!layers.length) history.replaceState({ ...history.state, [key]: false }, ''); return; }
  popping = true;
  try { layers.pop()?.close(); } finally { popping = false; arm(); }
 });
 return (close) => {
  const layer = { close }; layers.push(layer); arm();
  return () => {
   const i = layers.indexOf(layer);
   if (i >= 0) layers.splice(i, 1);
   if (!popping && !leaving && !layers.length && marked()) { leaving = true; history.back(); }
  };
 };
}

function mobileViewport() {
 const vv = window.visualViewport, page = document.documentElement, body = document.body;
 let pending = 0;
 const update = () => {
  pending = 0;
  // Não encolher o layout durante uma pinça de zoom: respeitar a ampliação da pessoa.
  if (vv && vv.scale !== 1) return;
  const height = vv?.height || innerHeight;
  const keyboard = innerHeight - height > 120 && document.activeElement?.matches('textarea, input:not([type]), input:is([type=text],[type=password],[type=search],[type=number],[type=url],[type=email])');
  const wasKeyboard = body.hasAttribute('data-web-keyboard');
  const messages = document.querySelector('#messages');
  const follows = (keyboard || wasKeyboard) && messages.clientHeight && messages.scrollHeight - messages.clientHeight - messages.scrollTop < 44;
  page.style.setProperty('--web-height', `${height}px`);
  page.style.setProperty('--web-top', `${vv?.offsetTop || 0}px`);
  body.toggleAttribute('data-web-keyboard', !!keyboard);
  if (follows) messages.scrollTop = messages.scrollHeight;
 };
 const schedule = () => { if (!pending) pending = requestAnimationFrame(update); };
 vv?.addEventListener('resize', schedule);
 vv?.addEventListener('scroll', schedule);
 addEventListener('resize', schedule);
 document.addEventListener('focusin', schedule);
 document.addEventListener('focusout', schedule);
 update();
}

export function inviteCode(value) {
 const raw = String(value || '').trim();
 const code = (s) => /^[a-z0-9]{4}-?[a-z0-9]{4}$/i.test(s) ? s.toUpperCase().replace(/^(....)-?/, '$1-') : '';
 if (code(raw)) return code(raw);
 try {
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol)) return '';
  const hash = url.hash.slice(1);
  let decoded = '';
  try { decoded = decodeURIComponent(hash); } catch {}
  return code(decoded) || code(url.searchParams.get('c') || '');
 } catch { return ''; }
}

// Web-only adaptation. Desktop capture and playback paths are not changed here.
export function initMobile(R) {
 const {S,V,settings}=R, $=s=>document.querySelector(s);
 const track = mobileLayers();
 mobileViewport();
 const toolbar=document.createElement('div');toolbar.id='mobile-tools';
 toolbar.innerHTML='<div class="mobile-actions"><button id="web-unlock">Retomar áudio</button><button id="web-mic-device">Microfone</button><button id="web-diagnostic">Diagnóstico</button></div><p id="mobile-hint"></p><small id="web-quality"></small>';
 const tool=s=>toolbar.querySelector(s);
 tool('#mobile-hint').textContent=R.WEB_VOICE?'Use fone. Bloquear a tela ou trocar de app pode pausar a call.':'Para falar, abra a sala pelo link seguro do anfitrião.';
 const audio = document.createElement('button'); audio.id='web-audio-options'; audio.className='icon-btn';
 audio.innerHTML=R.icon('settings',20); audio.setAttribute('aria-label','Opções de áudio'); audio.title='Opções de áudio';
 audio.onclick=()=>{
  const dialog=R.openModal(`<header><h2>Opções de áudio</h2><button class="icon-btn" data-close>${R.icon('x')}</button></header><div class="body"></div>`,{cls:'audio-dialog'});
  dialog.el.querySelector('.body').append(toolbar);
 };
 $('#call .pane-header').append(audio);
 const micStatus = document.createElement('button'); micStatus.id='web-audio-status';micStatus.className='btn hidden';
 micStatus.textContent='Toque para retomar o áudio';micStatus.onclick=()=>resumeAudio();
 $('#call-stage').before(micStatus);
 const nav = $('#web-nav');
 for(const b of nav.querySelectorAll('button')) {
  const pane=b.dataset.mobilePane;
  b.insertAdjacentHTML('afterbegin', R.icon({sidebar:'users',call:'headphones',chat:'chat'}[pane],19));
 }
 const install = window.ResenhaInstall;
 async function openInstall() {
  if(!install || install.standalone() || await install.prompt()) return;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/.test(navigator.userAgent);
  const steps = ios ? '<ol><li>Abra este link no Safari.</li><li>Toque em <b>Compartilhar</b> e escolha <b>Adicionar à Tela de Início</b>.</li><li>Se aparecer <b>Abrir como App da Web</b>, deixe ligado. Toque em <b>Adicionar</b>.</li></ol>'
   : android ? '<ol><li>Abra este link no Chrome.</li><li>Abra o menu <b>⋮</b> e toque em <b>Adicionar à tela inicial</b> ou <b>Instalar app</b>.</li><li>Confirme e abra o Resenha pelo ícone.</li></ol>'
   : '<p>No celular, abra este link no Safari (iPhone) ou no Chrome (Android). No computador, procure <b>Instalar</b> no menu do navegador.</p>';
  R.openModal(`<header><h2>Instalar na tela inicial</h2><button class="icon-btn" data-close>${R.icon('x')}</button></header><div class="body">${steps}</div><footer><button class="btn primary" data-close>Entendi</button></footer>`, {cls:'install-dialog'});
 }
 if(install) {
  const item=document.createElement('button');item.id='pwa-install';item.type='button';item.className='btn';item.textContent='Instalar na tela inicial';item.onclick=openInstall;
  $('.home-main').append(item);
  const refresh = () => { item.hidden=install.standalone(); };
  addEventListener('appinstalled',refresh);refresh();
 }
 let wake=null,wakeBusy=false,wakeWanted=false,recovering=false,interrupted=false;
 async function updateWake(force=false){
  const wanted=V.joined&&!document.hidden;
  if(!wanted){wakeWanted=false;if(wake){await wake.release().catch(()=>{});wake=null;}return;}
  if(wake||wakeBusy||(!force&&wakeWanted)||!navigator.wakeLock)return;
  wakeWanted=true;wakeBusy=true;
  try {wake=await navigator.wakeLock.request('screen');wake.addEventListener('release',()=>{wake=null;});if(!V.joined||document.hidden){await wake.release();wake=null;}}
  catch{}finally{wakeBusy=false;}
 }
 async function resumeAudio(){
  if(recovering)return;recovering=true;
  try {
   await R.ensureAudio();
   if(V.ctx?.state!=='running') await V.ctx.resume();
   if(V.outEl?.paused) await V.outEl.play().catch(()=>{});
   if(V.joined&&R.WEB_VOICE&&(!V.raw||V.raw.getAudioTracks().some(t=>t.readyState==='ended'))){await R.openMic();R.setMuted(V.muted,true);}
   for(const p of V.peers.values())if(['failed','disconnected'].includes(p.pc.iceConnectionState))p.pc.restartIce();
   interrupted=V.ctx?.state!=='running'||V.raw?.getAudioTracks().some(t=>t.muted||t.readyState==='ended');
   if(interrupted)R.toast('Toque novamente para liberar o áudio.');
   await updateWake(true);
  }catch(e){interrupted=true;R.toast('Áudio interrompido: toque para retomar. '+e.message,'err');}finally{recovering=false;}
 }
 tool('#web-unlock').onclick=resumeAudio;
 tool('#web-mic-device').disabled=!R.WEB_VOICE;
 tool('#web-mic-device').onclick=async()=>{
  try {if(!V.joined){R.toast('Entre em um canal de voz primeiro.');return;}
   const devices=await navigator.mediaDevices.enumerateDevices();
   const select=document.createElement('select');select.setAttribute('aria-label','Escolher microfone');
   const def=document.createElement('option');def.value='default';def.textContent='Microfone padrão';select.appendChild(def);
   for(const d of devices.filter(d=>d.kind==='audioinput'&&d.deviceId!=='default')){const o=document.createElement('option');o.value=d.deviceId;o.textContent=d.label||'Microfone';select.appendChild(o);}
   select.value=settings.inputDevice;select.onchange=async()=>{settings.inputDevice=select.value;R.saveSettings();try{await R.openMic();R.setMuted(V.muted,true);}catch(e){R.toast('Não foi possível trocar o microfone: '+e.message,'err');}};
   tool('#web-device-select')?.remove();select.id='web-device-select';toolbar.appendChild(select);select.focus();
  }catch(e){R.toast(e.message,'err');}
 };
 document.addEventListener('visibilitychange',()=>{updateWake(true);if(!document.hidden&&V.joined)resumeAudio();});
 navigator.mediaDevices?.addEventListener?.('devicechange',()=>{if(V.joined)resumeAudio();});
 window.addEventListener('online',()=>{if(V.joined)resumeAudio();});
 const watchedTracks=new WeakSet();
 function button(text,fn){const b=document.createElement('button');b.textContent=text;b.onclick=fn;return b;}
 function slider(label,value,onchange){const wrap=document.createElement('label');wrap.textContent=label;const range=document.createElement('input');range.type='range';range.min=0;range.max=200;range.value=value;range.setAttribute('aria-label',label);const out=document.createElement('output');out.textContent=value+'%';range.oninput=()=>{out.textContent=range.value+'%';onchange(+range.value)};wrap.append(range,out);return wrap;}
 let samples=[],previous=new Map(),sampling=false;
 async function sample(){
  if(sampling||document.hidden||!V.joined)return;sampling=true;
  try{const media=[];let peerIndex=0;
   for(const p of V.peers.values()){const i=peerIndex++,stats=await p.pc.getStats();media.push({peer:i,type:'state',connection:p.pc.connectionState,ice:p.pc.iceConnectionState});
    stats.forEach(s=>{if(s.type==='inbound-rtp'&&(s.kind==='audio'||s.kind==='video')){
     const old=previous.get(p.uid+':'+s.id);const row={peer:i,type:s.type,kind:s.kind,packetsLost:s.packetsLost,jitter:s.jitter,framesPerSecond:s.framesPerSecond,framesDecoded:s.framesDecoded,framesDropped:s.framesDropped,totalDecodeTime:s.totalDecodeTime};
     if(old&&s.packetsReceived>=old.received){const lost=Math.max(0,(s.packetsLost||0)-old.lost),received=s.packetsReceived-old.received;row.intervalLossPercent=lost+received?100*lost/(lost+received):null;}
     previous.set(p.uid+':'+s.id,{received:s.packetsReceived,lost:s.packetsLost||0});media.push(row);
    }if(s.type==='candidate-pair'&&s.state==='succeeded'&&s.nominated)media.push({peer:i,type:'connection',rtt:s.currentRoundTripTime});});
   }
   samples.push({at:Date.now(),context:V.ctx?.state,muted:V.muted,deafened:V.deafened,media});if(samples.length>120)samples.shift();
   const video=media.find(x=>x.kind==='video'),rtt=media.find(x=>x.type==='connection')?.rtt;
   tool('#web-quality').textContent=`${V.peers.size} conexões · RTT ${rtt==null?'—':Math.round(rtt*1000)+' ms'}${video?' · vídeo '+(video.framesPerSecond??'—')+' fps · perda '+(video.intervalLossPercent==null?'—':video.intervalLossPercent.toFixed(1)+'%'):''}`;
  }catch{}finally{sampling=false;}
 }
 tool('#web-diagnostic').onclick=()=>{const blob=new Blob([JSON.stringify({version:S.serverVersion||'1.4.0-preview.11',client:'web',secureContext:window.isSecureContext,userAgent:navigator.userAgent,samples},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='resenha-mobile-desempenho.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);};
 setInterval(()=>{
  updateWake();
  sync();
  if(!V.joined){previous.clear();micStatus.classList.add('hidden');return;}
  for(const t of V.raw?.getAudioTracks()||[])if(!watchedTracks.has(t)){watchedTracks.add(t);t.addEventListener('ended',()=>{interrupted=true;});t.addEventListener('mute',()=>{interrupted=true;});t.addEventListener('unmute',()=>{interrupted=false;});}
  const stopped=interrupted||V.ctx?.state!=='running'||V.raw?.getAudioTracks().some(t=>t.muted||t.readyState==='ended');
  micStatus.classList.toggle('hidden',!stopped);
 },1000);
 setInterval(sample,3000);

 // ---------- Segundo plano: controle de mídia e Picture in Picture ----------
 // Com a call tocando como mídia, o celular mostra o controle na notificação e não congela a página.
 // Onde o navegador permite, a live que você assiste vira Picture in Picture sozinha ao minimizar.
 const ms=navigator.mediaSession;let msKey='';
 const liveVideo=()=>[...document.querySelectorAll('#call-stage .tile.is-screen video')].find(v=>v.srcObject&&v.readyState>=2);
 function syncMediaSession(){
  if(!ms)return;
  const key=V.joined?V.channel+'|'+(S.roomName||''):'';if(key===msKey)return;msKey=key;
  try{
   if(!V.joined){ms.metadata=null;ms.playbackState='none';return;}
   const ch=S.channels.find(c=>c.id===V.channel)?.name||'Call';
   ms.metadata=new MediaMetadata({title:ch,artist:S.roomName||'Resenha',album:'Resenha',artwork:[{src:'icon.png',sizes:'256x256',type:'image/png'}]});
   ms.playbackState='playing';
   ms.setActionHandler('hangup',()=>R.leaveVoice());
  }catch{}
 }
 try{ms?.setActionHandler('enterpictureinpicture',async()=>{const v=liveVideo();if(v&&!document.pictureInPictureElement)await v.requestPictureInPicture().catch(()=>{});});}catch{}
 // Safari (iPhone): a live marcada com autoPictureInPicture vira PiP sozinha ao ir para a tela inicial.
 setInterval(()=>{syncMediaSession();for(const v of document.querySelectorAll('#call-stage .tile.is-screen video'))if('autoPictureInPicture' in v&&!v.autoPictureInPicture)v.autoPictureInPicture=true;},1000);

 // ---------- Pessoa na call: tocar abre uma folha com volume, live e mensagem ----------
 let sheet=null;
 const closeSheet=()=>sheet?.close();
 function openPerson(uid){
  const u=S.users.get(uid);if(!u||uid===S.myId)return;
  closeSheet();
  sheet=R.openModal(`<header><h2>Pessoa na call</h2><button class="icon-btn" data-close>${R.icon('x')}</button></header><div class="body m-person"></div>`,{cls:'person-dialog',onClose:()=>{sheet=null;}});
  const panel=sheet.el.querySelector('.m-person');
  const head=document.createElement('div');head.className='m-sheet-head';
  const av=document.createElement('div');av.className='avatar';if(u.avatar)av.style.backgroundImage=`url(${u.avatar})`;else{av.style.backgroundColor=u.color||'#5865f2';av.textContent=(u.name||'?').trim().slice(0,1).toUpperCase();}
  const who=document.createElement('div');const nm=document.createElement('strong');nm.textContent=u.name;const st=document.createElement('small');st.textContent=u.sharing?'Ao vivo agora':u.deafened?'Sem áudio':u.muted?'Microfone desligado':'Na call';who.append(nm,st);
  head.append(av,who);panel.appendChild(head);
  panel.appendChild(slider('Volume',settings.userVolumes[u.name]??100,v=>{settings.userVolumes[u.name]=v;R.saveSettings();R.applyUserVolume(uid)}));
  if(u.sharing){
   panel.appendChild(slider('Som da live',settings.streamVolumes[u.name]??100,v=>{settings.streamVolumes[u.name]=v;R.saveSettings();R.applyUserVolume(uid)}));
   if(!V.watching.has(uid)){const live=button('Assistir',()=>{R.setWatching(uid,true);closeSheet();});live.className='primary';panel.appendChild(live);}
  }
  if(uid!=='dj-resenha')panel.appendChild(button('Mensagem privada',()=>{closeSheet();R.openDM(uid);}));

 }
 // Captura antes do clique normal do quadro (que no PC foca a pessoa).
 document.addEventListener('click',e=>{
  const t=e.target.closest('#call-stage .tile[data-key^="user:"]');
  if(!t||t.classList.contains('is-dj')||e.target.closest('.tile-tools button'))return;
  const uid=t.dataset.key.slice(5);if(uid===S.myId||uid==='dj-resenha')return;
  e.preventDefault();e.stopPropagation();openPerson(uid);
 },true);
 function sync() {
  audio.hidden=!V.joined && R.WEB_VOICE;
  tool('#web-quality').textContent=V.joined ? tool('#web-quality').textContent : 'Entre na call para ouvir.';
 }
 sync();
 document.addEventListener('keydown',e=>{
  if(!['Enter',' '].includes(e.key)||!e.target.matches('#call-stage .tile[role=button]'))return;
  e.preventDefault();e.target.click();
 });
 window.addEventListener('pagehide',()=>{wake?.release().catch(()=>{});});
 return {track,sync,openInstall};
}
