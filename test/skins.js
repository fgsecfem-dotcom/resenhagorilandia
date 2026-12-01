// Hospedeiro dos temas com sala própria: monta só no tema certo e com sala aberta, atualiza, desmonta ao trocar e sobrevive a erro do tema.
const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const kids=[],html={dataset:{}};
const el=()=>({className:'',id:'',remove(){const i=kids.indexOf(this);if(i>=0)kids.splice(i,1);}});
const ctx=vm.createContext({window:{THEMES:{resenha:{},sintonia:{skin:true},ape:{skin:true}}},console:{error(){}},
 document:{documentElement:html,createElement:el,getElementById:()=>({append:(n)=>kids.push(n)})}});
vm.runInContext(fs.readFileSync(require.resolve('../app/skins/skins.js'),'utf8'),ctx);
const S=ctx.window.ResenhaSkins,log=[];
const fake=(n)=>({mount:(root,a)=>log.push(n+':mount:'+(root.id)+':'+typeof a.ok),update:(m)=>log.push(n+':update:'+m.v),speaking:(ids)=>log.push(n+':speak:'+ids.size),unmount:()=>log.push(n+':unmount')});
S.register('sintonia',fake('s'));S.register('ape',{...fake('a'),update(){throw new Error('quebrou');}});
const actions={ok(){}};
S.sync('resenha',{v:1},actions);assert.equal(S.active,'');assert.equal(kids.length,0,'tema sem sala própria não monta nada');
S.sync('sintonia',null,actions);assert.equal(S.active,'','sem sala aberta não monta');
S.sync('sintonia',{v:1},actions);S.sync('sintonia',{v:2},actions);S.speaking(new Set(['a','b']));
assert.equal(S.active,'sintonia');assert.equal(html.dataset.skin,'sintonia');assert.equal(kids.length,1);
S.sync('ape',{v:3},actions);assert.equal(S.active,'ape','erro no update não derruba o app nem o tema');assert.equal(kids.length,1);
S.sync('resenha',{v:4},actions);assert.equal(S.active,'');assert.equal(html.dataset.skin,undefined);assert.equal(kids.length,0);
assert.deepEqual(log,['s:mount:skin-root:function','s:update:1','s:update:2','s:speak:2','s:unmount','a:mount:skin-root:function','a:unmount']);
console.log('PASS: temas com sala própria montam, atualizam e desmontam no hospedeiro sem derrubar o app');

const { orbit, projection } = require('../app/skins/ape.js');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);
const base = projection(orbit());
const [x, y] = base.point(3, 1, 2);
near(x, 2 * Math.sqrt(3) * 15); near(y, 4 * 15 - 2 * 30);
const left = projection(orbit(-30, -8)), right = projection(orbit(30, 8));
assert.ok(left.point(1, 0, 0)[0] > right.point(1, 0, 0)[0], 'yaw muda a largura das paredes em sentidos opostos');
assert.ok(left.point(1, 0, 0)[1] + left.point(0, 1, 0)[1] < right.point(1, 0, 0)[1] + right.point(0, 1, 0)[1], 'inclinar muda o plano do chão');
assert.equal(orbit(1000, -1000).yaw, 32);
assert.equal(orbit(-1000, 1000).pitch, 10);
assert.equal(orbit(Infinity, NaN).yaw, 0);
for (const p of [left, base, right]) {
  assert.ok(p.point(1, 0, 0)[1] > 0 && p.point(0, 1, 0)[1] > 0, 'o interior das duas paredes continua visível');
  const q = p.point(2, 3, 4), s = p.point(1, 5, 6), sum = p.point(3, 8, 10);
  near(q[0] + s[0], sum[0]); near(q[1] + s[1], sum[1]);
}
console.log('PASS: câmera do Apê conserva o padrão e projeta a órbita dentro do corte');

const { cameraBox } = require('../app/skins/ape.js');
const field = [0, -100, 200, 400], zoomed = cameraBox(field, 1.25);
assert.deepEqual(zoomed, [20, -60, 160, 320], 'zoom preserva o centro e a proporção');
assert.deepEqual(cameraBox(field, 99), cameraBox(field, 1.5), 'zoom máximo de 150%');
assert.deepEqual(cameraBox(field, 0), cameraBox(field, .8), 'zoom mínimo de 80%');
assert.deepEqual(cameraBox(field, NaN), field, 'zoom inválido volta ao normal');
console.log('PASS: zoom do Apê mantém centro e respeita os limites');
const { defaultCamera } = require('../app/skins/ape.js');
const returned = defaultCamera(); returned.yaw = 30; returned.zoom = 1.4;
assert.deepEqual(defaultCamera(), { yaw: 0, pitch: 0, zoom: 1 }, 'restauração volta às três coordenadas originais');

const { roomLight } = require('../app/skins/ape.js');
assert.deepEqual([0, 5, 6, 12, 17, 18, 23].map(roomLight), ['noite', 'noite', 'dia', 'dia', 'dia', 'noite', 'noite']);
console.log('PASS: luz do Apê vira às 06h e às 18h locais');

const { roomArtwork } = require('../app/skins/ape.js');
const style = { color:'#bd836a', ini:'A', ink:'#0b0638', day:true };
const detailed = roomArtwork('lounge', style);
assert.match(detailed, /class="ap-decal-floor"/);
assert.match(detailed, /class="ap-decal-cafe"/);
assert.match(detailed, /<radialGradient id="ap-\d+-contact"/);
assert.match(detailed, /fill="url\(#ap-\d+-contact\)"/);
assert.doesNotMatch(detailed, /<filter|<feGaussianBlur|<animate/);
assert.doesNotMatch(roomArtwork('cinema', style), /class="ap-decal-cafe"/);
assert.ok((detailed.match(/<polygon /g) || []).length <= 380, 'as faces internas dos voxels não entram no SVG');
console.log('PASS: decalques e sombras estáticos do Apê, sem filtros');
