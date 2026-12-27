// ---------- cor: hex <-> OKLCH (Björn Ottosson) ----------
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
function oklch(hex) {
  const [r, g, b] = hex2rgb(hex).map(toLin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L, C: Math.hypot(A, B), H: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
}
function fromOklch({ L, C, H }) {
  const f = (c) => { const a = c * Math.cos((H * Math.PI) / 180), b = c * Math.sin((H * Math.PI) / 180);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]; };
  let c = C, rgb = f(c); while (c > 0 && rgb.some((v) => v < -0.0005 || v > 1.0005)) { c -= 0.002; rgb = f(c); } // reduz o croma até caber no sRGB
  return '#' + rgb.map((v) => Math.round(Math.min(1, Math.max(0, toSrgb(Math.max(0, v)))) * 255).toString(16).padStart(2, '0')).join('');
}
function mix(a, b, t) { // t = quanto de b; interpolação em OKLab, sem passar por matizes intermediários
  const A = oklch(a), B = oklch(b), r = Math.PI / 180;
  const aa = A.C * Math.cos(A.H * r) * (1 - t) + B.C * Math.cos(B.H * r) * t, bb = A.C * Math.sin(A.H * r) * (1 - t) + B.C * Math.sin(B.H * r) * t;
  return fromOklch({ L: A.L + (B.L - A.L) * t, C: Math.hypot(aa, bb), H: Math.atan2(bb, aa) / r });
}
const lum = (h) => { const [r, g, b] = hex2rgb(h).map(toLin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const tint = (bg, fg, alpha) => '#' + hex2rgb(bg).map((c, i) => Math.round(255 * (c * (1 - alpha) + hex2rgb(fg)[i] * alpha)).toString(16).padStart(2, '0')).join('');
const rgba = (h, a) => `rgba(${hex2rgb(h).map((v) => Math.round(v * 255)).join(',')},${a})`;
// aproxima fg de toward até passar do contraste mínimo contra todos os fundos dados
// Acessibilidade (item 2 e 3 da auditoria): texto sobre cor de destaque e cor de pessoa legível no tema atual.
const worst = (c, bgs) => Math.min(...[].concat(bgs).map((b) => contrast(c, b)));
// Preto ou branco: pelo menos uma dessas tintas sempre passa de 4,5:1.
const inkOn = (bg) => contrast('#ffffff', bg) >= contrast('#000000', bg) ? '#ffffff' : '#000000';
// a mesma cor, com o matiz e o croma mantidos, e só a luminosidade ajustada até dar `min`:1 contra todos os fundos
function readableHue(hex, bgs, min = 4.5) {
  bgs = [].concat(bgs); if (worst(hex, bgs) >= min) return hex;
  const o = oklch(hex), darkBg = bgs.reduce((s, b) => s + lum(b), 0) / bgs.length < 0.35;
  for (const dir of darkBg ? [1, -1] : [-1, 1]) {
    for (let L = o.L, n = 0; n < 100 && L >= 0 && L <= 1; n++, L += dir * 0.01) { const c = fromOklch({ L: Math.min(1, Math.max(0, L)), C: o.C, H: o.H }); if (worst(c, bgs) >= min) return c; }
  }
  return worst('#ffffff', bgs) >= worst('#000000', bgs) ? '#ffffff' : '#000000';
}

// ---------- paletas do Resenha: 60 fundo · 30 parceira · 10 impacto ----------
window.RESENHA_PALETTES = {
  pipoca:   { name: 'Pipoca',   dark: true,  c: ['#19191b', '#f1f1f3', '#ff914d'] },
  musgo:    { name: 'Musgo',    dark: true,  c: ['#1b211d', '#ebf0ea', '#ff70ae'] },
  petroleo: { name: 'Petróleo', dark: true,  c: ['#142327', '#e4eff2', '#ff866e'] },
  vinho:    { name: 'Vinho',    dark: true,  c: ['#251a20', '#f4eaef', '#57dcb2'] },
  marinho:  { name: 'Marinho',  dark: true,  c: ['#171e2f', '#eaf0ff', '#ffa14d'] },
  cacau:    { name: 'Cacau',    dark: true,  c: ['#241f1c', '#f4ede8', '#ffd05c'] },
  lona:     { name: 'Lona',     dark: false, c: ['#faf8f4', '#292624', '#e96a22'] },
  marmore:  { name: 'Mármore',  dark: false, c: ['#f7f5ef', '#282921', '#20834b'] },
  gelo:     { name: 'Gelo',     dark: false, c: ['#f8f9fb', '#202228', '#e74938'] },
};
// "Automático" segue o sistema: Pipoca no escuro, Lona no claro.
const AUTO_PALETTE = { dark: 'pipoca', light: 'lona' };

// Tokens de interface a partir das 3 cores. Todo texto passa pelo contraste mínimo (4,5:1) antes de sair.
function paletteTokens([c60, c30, c10], dark) {
  const s = (t) => mix(c60, c30, t);
  const panel = dark ? s(.065) : '#ffffff', side = s(dark ? .043 : .06);
  const active = s(dark ? .15 : .105); // seleção neutra, como no Mac; a cor fica para ação e foco
  const surfaces = [c60, panel, side, active, s(.11), s(.14)];
  const ink = (hex, min = 4.5) => readableHue(hex, surfaces, min);
  const hover = mix(c10, dark ? '#ffffff' : '#000000', .09);
  return {
    c60, c30, ink30: c60, 'bg-rail': side, 'bg-side': side, 'bg-main': c60, 'call-bg': c60,
    'bg-panel': panel, 'bg-input': dark ? s(.035) : panel, 'bg-float': dark ? s(.105) : panel,
    text: c30, 'text-hi': c30, muted: ink(s(.68)), muted2: ink(s(.58)), icon: ink(s(.77)),
    accent: c10, blurple: c10, 'blurple-h': hover, 'accent-soft': rgba(c10, .14),
    'on-accent': inkOn(c10), 'on-primary': inkOn(c10), 'on-primary-hover': inkOn(hover),
    link: ink(c10), focus: ink(c10, 3), 'focus-inv': '#ffffff',
    green: ink('#31bb6a'), yellow: ink('#ebaf36'), red: ink('#ff635d'),
    speak: ink('#31bb6a', 3), 'side-speak': ink('#31bb6a', 3),
    hover: s(.09), active, line: s(.15), line2: s(.20), line3: s(.11), edge: ink(s(.4), 3),
    'msg-hover': s(.06), scroll: s(.35), btn: dark ? s(.11) : panel, 'btn-h': s(.14), seg: dark ? s(.24) : panel,
  };
}
window.resenhaTokens = (key) => { const p = valid(key) ? window.RESENHA_PALETTES[key] : window.RESENHA_PALETTES.pipoca; return paletteTokens(p.c, p.dark); };
window.colorContrast = contrast;

window.THEMES = { resenha: { name: 'Resenha', palettes: true } };
window.VISIBLE_THEMES = ['resenha'];
window.RETIRED_THEMES = { vidro: 'resenha', sintonia: 'resenha', ape: 'resenha', caderno: 'resenha', mergulho: 'resenha', system: 'resenha', arcDark: 'resenha', arcLight: 'resenha', discord: 'resenha', meianoite: 'resenha', claro: 'resenha', roxo: 'resenha', oceano: 'resenha',
  floresta: 'resenha', sangue: 'resenha', pastel: 'resenha', creme: 'resenha', midnight: 'resenha', ember: 'resenha', nord: 'resenha', mocha: 'resenha', rose: 'resenha',
  vision: 'resenha', visionNoite: 'resenha', holofoil: 'resenha', cosmos: 'resenha', neon: 'resenha', brasa: 'resenha', bento: 'resenha', cinema: 'resenha',
  esmeralda: 'resenha', echo: 'resenha', sunset: 'resenha', holografico: 'resenha', menta: 'resenha', twinkle: 'resenha', aurora: 'resenha', cromo: 'resenha', grafite: 'resenha',
  terminal: 'resenha', cafe: 'resenha', onix: 'resenha', abissal: 'resenha', noturno: 'resenha', ametista: 'resenha', fucsia: 'resenha', horizonte: 'resenha', ambar: 'resenha', titanio: 'resenha' };
window.RETIRED_PALETTES = { vidro: 'pipoca', sintonia: 'vinho', ape: 'marinho', caderno: 'marmore', mergulho: 'marinho',
  vision: 'pipoca', visionNoite: 'pipoca', holofoil: 'pipoca', holografico: 'pipoca', menta: 'petroleo', aurora: 'marinho', cafe: 'cacau', horizonte: 'pipoca', arcLight: 'lona', claro: 'gelo', bento: 'marmore', titanio: 'marmore', grafite: 'marmore', cromo: 'marmore', terminal: 'marmore',
  brasa: 'cacau', ambar: 'cacau', creme: 'cacau', cinema: 'vinho', fucsia: 'vinho', sangue: 'vinho', sunset: 'vinho', pastel: 'vinho',
  cosmos: 'marinho', noturno: 'marinho', abissal: 'marinho', twinkle: 'marinho', esmeralda: 'petroleo', oceano: 'petroleo', nord: 'petroleo',
  neon: 'musgo', echo: 'musgo', ametista: 'musgo', roxo: 'musgo', floresta: 'musgo' };

const systemAppearance = matchMedia('(prefers-color-scheme: dark)');
let activeTheme = 'resenha', activePalette = 'auto', activeVars = null;
const nameCache = new Map();
const resolveKey = key => typeof key === 'string' && Object.hasOwn(window.RETIRED_THEMES, key) ? window.RETIRED_THEMES[key] : 'resenha';
const valid = key => typeof key === 'string' && Object.hasOwn(window.RESENHA_PALETTES, key);
const resolvePalette = key => valid(key) ? key : AUTO_PALETTE[systemAppearance.matches ? 'dark' : 'light'];
function themeFor(key, palette) {
  const p = window.RESENHA_PALETTES[resolvePalette(palette)];
  return { key: resolveKey(key), light: !p.dark, vars: paletteTokens(p.c, p.dark) };
}
window.applyTheme = function (key, palette = activePalette) {
  activeTheme = resolveKey(key); activePalette = window.savedTheme(key, palette).color;
  const t = themeFor(activeTheme, activePalette), root = document.documentElement;
  for (const [k, v] of Object.entries(t.vars)) root.style.setProperty('--' + k, v);
  activeVars = t.vars; nameCache.clear();
  if (root.dataset) { root.dataset.tk = t.key; root.dataset.palette = t.key === 'resenha' ? resolvePalette(activePalette) : ''; }
  root.classList.toggle('light', !!t.light);
  root.style.colorScheme = t.light ? 'light' : 'dark';
  window.resenhaNative?.setWindowColors?.(t.vars['bg-rail'], t.vars.icon); // a mesma cor do #titlebar, para os botões da janela sumirem nele
  try { window.dispatchEvent?.(new Event('resenha-theme')); } catch {}
  return t.vars;
};
// Automático acompanha o sistema ao vivo; uma paleta escolhida fica fixa.
systemAppearance.addEventListener('change', () => { if (activeTheme === 'resenha' && activePalette === 'auto') window.applyTheme('resenha', activePalette); });
window.themePreview = (key, palette) => themeFor(key, palette).vars;
// Cor de uma pessoa (nome no chat, lista) legível no tema atual: mesmo matiz, luminosidade ajustada para 4,5:1 contra os fundos de texto. `bg` opcional (hex ou lista) para telas com fundo próprio.
window.readableColor = (hex, bg) => {
  if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return hex;
  const v = activeVars || themeFor(activeTheme, activePalette).vars;
  const bgs = bg === 'sidebar' ? [v['bg-side'], v.hover, v.active]
    : bg ? [].concat(bg) : [v['bg-main'], v['bg-panel'], v['bg-input'], v['bg-float'], v.active, tint(v['bg-main'], '#f0b232', .15)];
  const k = hex.toLowerCase() + '|' + bgs.join(',');
  if (!nameCache.has(k)) {
    if (nameCache.size >= 512) nameCache.clear();
    nameCache.set(k, readableHue(hex.toLowerCase(), bgs, 4.5));
  }
  return nameCache.get(k);
};
// Cor da inicial dentro de um avatar de cor `hex`: branca ou escura, a que tiver mais contraste.
// Inicial do avatar: branca sempre que alcança `min` (4,5:1 nos avatares pequenos; 3:1 nos grandes da call, letra grande e em negrito, WCAG 1.4.3).
window.avatarInk = (hex, min = 4.5) => { if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return '#ffffff'; hex = hex.toLowerCase(); return contrast('#ffffff', hex) >= min ? '#ffffff' : inkOn(hex); };
window.themeLight = (key, palette) => !!themeFor(key, palette).light;
window.themeKey = resolveKey; // tema salvo (inclusive os retirados) -> tema atual
// Preferência salva -> { theme, color } atual. Tema retirado leva junto a paleta mais parecida; paleta que não existe vira Automático.
window.savedTheme = (theme, color) => {
  const old = typeof theme === 'string' && Object.hasOwn(window.RETIRED_PALETTES, theme);
  return { theme: 'resenha', color: old ? window.RETIRED_PALETTES[theme] : theme === 'resenha' && valid(color) ? color : 'auto' };
};
