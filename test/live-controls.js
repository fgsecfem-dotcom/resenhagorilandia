const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../app/client.js'),'utf8');
const code=source.slice(source.indexOf('function updateTile('),source.indexOf('function setWatching('));
(async()=>{
 const handlers={},buttons=new Map();let exited=0,watchChange;
 const video={srcObject:null,paused:false,play:async()=>{video.paused=false},pause:()=>{video.paused=true}};
 const tools={innerHTML:'',dataset:{}},label={innerHTML:''},body={querySelector:()=>video};
 const tile={classList:{toggle(){}},dataset:{},firstElementChild:body,querySelector:s=>s==='video'?video:s==='.label'?label:tools,requestFullscreen:async()=>{context.document.fullscreenElement=tile}};
 const V={muted:false,deafened:false,screen:{id:'mine'},previewHidden:false,windowVisible:true,watching:new Map(),focus:null,joined:true};
 const context=vm.createContext({V,micMuted:()=>V.muted||V.deafened,settings:{keyLiveFull:'F11'},shortcutTip:(label, action)=>action==='liveFull'?label+' · F11':label,S:{myId:'me'},WEB_VIEWER:false,camera:{streamOf:()=>null},tileCache:new Map([['screen:me',tile],['screen:other',tile]]),makeTile:()=>tile,icon:n=>n,esc:s=>s,nameHTML:u=>u.name,renderCall:()=>{},getRemoteScreen:()=>({id:'remote'}),setMuted:m=>{V.muted=m},setDeafened:d=>{V.deafened=d},setWatching:(id,active)=>{watchChange=[id,active]},document:{fullscreenElement:null,exitFullscreen:async()=>{exited++;context.document.fullscreenElement=null}},$: (selector,parent)=>{if(!buttons.has(selector))buttons.set(selector,{addEventListener:(event,fn)=>{handlers[selector]=fn}});return buttons.get(selector)}});
 vm.runInContext(code,context);context.updateTile('screen:me',{id:'me',name:'Me'},true);
 assert(tools.innerHTML.includes('Tela cheia · F11'));
 await handlers['[data-full]']();assert.equal(context.document.fullscreenElement,tile);
 let stopped=0; const event={stopPropagation(){stopped++}};
 handlers['[data-live-mic]'](event);assert(V.muted);handlers['[data-live-deafen]'](event);assert(V.deafened);assert.equal(stopped,2,'controls stop the click before state updates replace the target');assert.equal(context.document.fullscreenElement,tile);
 handlers['[data-live-pause]']();assert(video.paused);handlers['[data-live-pause]']();assert(!video.paused);
 await handlers['[data-stop]']();assert.equal(exited,1);assert(V.previewHidden);assert(V.screen,'Hiding own preview must preserve capture');assert(V.joined);
 V.watching.set('other','stream');context.document.fullscreenElement=tile;context.updateTile('screen:other',{id:'other',name:'Other',screenStreamId:'stream'},true);
 await handlers['[data-stop]']();assert.deepEqual(watchChange,['other',false]);assert(V.joined,'Leaving live must preserve voice call');assert.equal(context.document.fullscreenElement,null);
 console.log('PASS: tile fullscreen, microphone/deafen controls, pause, own-preview preservation and unsubscribe without leaving voice');
})().catch(e=>{console.error(e);process.exitCode=1});

// Idle controls: show on activity, hide after timeout, keep visible over controls.
{
 let pending,hover=false;const listeners={},classes=new Set();
 const tile={classList:{add:x=>classes.add(x),remove:x=>classes.delete(x)},addEventListener:(e,f)=>listeners[e]=f,querySelector:()=>({matches:()=>hover})};
 const context=vm.createContext({document:{fullscreenElement:tile},clearTimeout:()=>{pending=null},setTimeout:(fn,ms)=>{assert.equal(ms,2500);pending=fn;return 1;}});
 vm.runInContext(source.slice(source.indexOf('function installLiveOverlay('),source.indexOf('function makeTile(')),context);
 context.installLiveOverlay(tile);listeners.pointermove();assert(classes.has('controls-visible'));pending();assert(!classes.has('controls-visible'));
 listeners.keydown();assert(classes.has('controls-visible'));hover=true;pending();assert(classes.has('controls-visible'));hover=false;pending();assert(!classes.has('controls-visible'));
 tile.disposeOverlay();assert.equal(pending,null);
 console.log('PASS: fullscreen overlay idle timer, pointer/keyboard reveal, hover hold and cleanup');
}


{
 const from = source.indexOf('function layoutGrid()');
 const ctx = vm.createContext({});
 const helpers = source.slice(from, source.indexOf('new ResizeObserver(() => layoutGrid()', from));
 vm.runInContext(helpers, ctx);
 assert.equal(ctx.avatarGrid(5, 1050, 435).cols, 3, 'cinco pessoas ficam em duas fileiras equilibradas');
 assert.equal(ctx.avatarGrid(3, 1000, 460).cols, 3, 'três pessoas cabem lado a lado');
 assert.equal(ctx.avatarGrid(4, 590, 600).cols, 2, 'quatro pessoas em uma área mais estreita formam 2×2');
 assert.equal(ctx.avatarGrid(1, 0, 400), null, 'não mede quadros enquanto a sala está escondida');
 console.log('PASS: grade de avatares maximiza os círculos e equilibra fileiras');
}

// Uma ação por pessoa: nome acessível, inscrição certa e selo sem ação após assistir.
{
 const users = [{id:'felipe',name:'Felipe',sharing:true}, {id:'bia',name:'Bia',sharing:true}];
 const subscriptions = [];
 const tiles = new Map(users.map(u => {
   const body = {dataset:{}}, label = {}, tools = {dataset:{},addEventListener(event,fn){this.activate=fn}};
   return ['user:' + u.id, {dataset:{},classList:{toggle(){}},firstElementChild:body,querySelector:s=>s==='.label'?label:tools,tools}];
 }));
 const V = {watching:new Map()};
 const ctx = vm.createContext({V,S:{myId:'ana'},camera:{streamOf:()=>null},tileCache:tiles,isSpeaking:()=>false,WEB_VIEWER:false,icon:n=>n,esc:s=>s,avatarHTML:u=>u.name,nameHTML:u=>u.name,voiceQualityHTML:()=>'',setWatching:(id,on)=>subscriptions.push([id,on]),$: (selector,tools)=>tools.innerHTML.includes('data-watch') ? tools : null});
 vm.runInContext(code,ctx);
 for (const u of users) {
   const {tools} = ctx.updateTile('user:'+u.id,u,false);
   assert.match(tools.innerHTML, /<button[^>]+data-watch[^>]*>/);
   assert.match(tools.innerHTML, /Assistir à live/);
   assert(tools.innerHTML.includes(`aria-label="Assistir à live de ${u.name}"`));
   tools.activate({stopPropagation(){}});
 }
 assert.deepEqual(subscriptions,[['felipe',true],['bia',true]]);
 V.watching.set('felipe','stream');
 const {tools} = ctx.updateTile('user:felipe',users[0],false);
 assert.match(tools.innerHTML, /<span[^>]+watch-seal[^>]*>Assistindo<\/span>/);
 assert.doesNotMatch(tools.innerHTML, /<button/);
 console.log('PASS: CTA individual das lives e selo sem ação depois de assistir');
}

// O atalho do canal espera a entrada na call e não assina uma live encerrada na espera.
(async()=>{
 const start=source.indexOf('async function watchChannelLive('), end=source.indexOf('function renderChannels(',start);
 const live={id:'felipe',voiceChannel:'lobby',sharing:true};
 const watching=[];
 const V={joined:false,channel:null,watching:new Map()};
 let join;
 const ctx=vm.createContext({V,S:{myId:'ana',users:new Map([[live.id,live]])},joinVoice:id=>new Promise(resolve=>{join=()=>{V.joined=true;V.channel=id;resolve()}}),setWatching:(...args)=>watching.push(args)});
 vm.runInContext(source.slice(start,end),ctx);
 const pending=ctx.watchChannelLive(live.id);
 assert.deepEqual(watching,[]);
 join();await pending;
 assert.deepEqual(watching,[[live.id,true]]);
 V.joined=false;
 const ended=ctx.watchChannelLive(live.id);
 live.sharing=false;join();await ended;
 assert.equal(watching.length,1);
 console.log('PASS: atalho da barra entra no canal antes de assistir e descarta live encerrada');
})().catch(e=>{console.error(e);process.exitCode=1});
