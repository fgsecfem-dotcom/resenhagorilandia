// Monta o PWA em <saída> a partir de app/ (mesmo código do app de PC, no modo celular).
// Uso: electron.exe pwa/build-pwa.js <saída>   (roda como app Electron para desenhar os ícones)
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const root = path.join(__dirname, '..'), src = path.join(root, 'app');
const out = path.resolve(process.argv[process.argv.length - 1]);
const version = require(path.join(root, 'package.json')).version;
const background = '#0e0f13';
const splashSizes = [[375,667,2],[375,812,3],[390,844,3],[393,852,3],[414,896,2],[414,896,3],
  [428,926,3],[430,932,3],[768,1024,2],[810,1080,2],[820,1180,2],[834,1194,2],[1024,1366,2]];
const splash = splashSizes.flatMap(([w,h,dpr]) => ['portrait','landscape'].map((orientation) => ({
  w, h, dpr, orientation, file: `pwa-splash-${w}x${h}-${dpr}-${orientation}.png`,
})));

// Só o necessário para o navegador (nada de instalador, ícones de Windows/Mac ou janela de inicialização).
// dfn3: filtro de ruído só do PC (22 MB); o celular usa o RNNoise de vendor/ns.
const SKIP = /^(launcher[.-]|pipoca-.*-master\.png$|brand-pipoca\.png$|.*\.ico$|.*\.icns$|icon256\.png$|dfn3$)/;
function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (SKIP.test(e.name)) continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b);
  }
}
const list = (dir, base = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? list(path.join(dir, e.name), base + e.name + '/') : [base + e.name]);

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  fs.rmSync(out, { recursive: true, force: true });
  copyDir(src, out);
  for (const f of ['pwa.js', 'pwa-boot.js']) fs.copyFileSync(path.join(__dirname, f), path.join(out, f));
  fs.copyFileSync(path.join(root, 'node_modules/mqtt/dist/mqtt.min.js'), path.join(out, 'mqtt.min.js'));

  // index.html: manifesto, ícone do iPhone e os scripts do PWA antes do app.
  let html = fs.readFileSync(path.join(src, 'index.html'), 'utf8');
  html = html.replace('<link rel="icon" type="image/png" href="icon.png">',
    '<link rel="icon" type="image/png" href="icon.png">\n<link rel="manifest" href="manifest.webmanifest">\n<meta name="theme-color" content="#0e0f13">\n<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n<meta name="apple-mobile-web-app-title" content="Resenha">\n<link rel="apple-touch-icon" href="pwa-icon-180.png">');
  html = html.replace('<script src="tunnel.js"></script>', '<script src="tunnel.js"></script>\n<script src="mqtt.min.js"></script>\n<script src="pwa.js"></script>\n<script src="pwa-boot.js"></script>');
  if (!html.includes('pwa.js')) throw new Error('não achei onde pôr os scripts do PWA no index.html');
  html = html.replace('</head>', `<meta name="resenha-version" content=${JSON.stringify(version)}>\n</head>`);
  html = html.replace('</head>', splash.map(({w,h,dpr,orientation,file}) =>
    `<link rel="apple-touch-startup-image" href="${file}" media="(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: ${orientation})">`).join('\n') + '\n</head>');
  fs.writeFileSync(path.join(out, 'index.html'), html);

  // Ícones da Pipoquinha (padrão) para a tela inicial do celular.
  const pipoca = fs.readFileSync(path.join(src, 'pipoca.js'), 'utf8');
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,<body></body>');
  const art = await win.webContents.executeJavaScript(`(async()=>{${pipoca};
    const load = async (svg) => { const i = new Image(); i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); await i.decode(); return i; };
    const draw = (i, w, h, size, fill) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h; const ctx = c.getContext('2d');
      if (fill) { ctx.fillStyle = fill; ctx.fillRect(0, 0, w, h); }
      ctx.drawImage(i, (w - size) / 2, (h - size) / 2, size, size);
      return c.toDataURL('image/png').split(',')[1];
    };
    const full = PIPOCA.pipocaSVG('quentinha',1024);
    // Fundo opaco até as bordas e todo o rosto dentro do círculo seguro do sistema.
    const mask = full.replace('<rect width="84" height="84" rx="20"','<rect width="84" height="84" rx="0"');
    const i = await load(full), m = await load(mask);
    const entries = [180,192,512].map(s => ['pwa-icon-' + s + '.png', draw(i,s,s,s)]);
    entries.push(['pwa-maskable-512.png', draw(m,512,512,512)]);
    for (const {w,h,dpr,orientation,file} of ${JSON.stringify(splash)}) {
      const portrait = orientation === 'portrait';
      entries.push([file, draw(i, (portrait ? w : h) * dpr, (portrait ? h : w) * dpr, 90 * dpr, ${JSON.stringify(background)})]);
    }
    return entries;
  })()`);
  for (const [file, png] of art) fs.writeFileSync(path.join(out, file), Buffer.from(png, 'base64'));

  fs.writeFileSync(path.join(out, 'manifest.webmanifest'), JSON.stringify({
    name: 'Resenha', short_name: 'Resenha', description: 'Call, live e chat com a galera. Entre pelo código da sala.',
    id: './', start_url: './', scope: './', display: 'standalone', orientation: 'any', background_color: background, theme_color: background, lang: 'pt-BR',
    icons: [{ src: 'pwa-icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'pwa-icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
  }, null, 2));

  // Service worker com a lista de arquivos e uma versão que muda sempre que algum arquivo muda.
  const files = list(out).sort();
  const worker = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8');
  const hash = crypto.createHash('sha256').update(worker);
  for (const f of files) hash.update(f).update(fs.readFileSync(path.join(out, f)));
  const tag = version + '-' + hash.digest('hex').slice(0, 10);
  // As telas de abertura do iOS são opcionais; não baixar todas para cada aparelho.
  const shell = files.filter((f) => !f.startsWith('pwa-splash-'));
  const sw = worker.replace("'__VERSION__'", JSON.stringify(tag)).replace('__FILES__', JSON.stringify(['', ...shell]));
  fs.writeFileSync(path.join(out, 'sw.js'), sw);
  fs.writeFileSync(path.join(out, '.nojekyll'), ''); // GitHub Pages: servir arquivos como estão
  console.log('PWA pronto em', out, '·', files.length, 'arquivos · versão', tag);
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
