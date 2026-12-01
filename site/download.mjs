const project = 'https://github.com/fgsecfem-dotcom/resenhagorilandia';
const webapp = 'https://fgsecfem-dotcom.github.io/resenhagorilandia/';
export const installer = `${project}/releases/latest/download/Resenha-Setup.exe`;
const api = 'https://api.github.com/repos/fgsecfem-dotcom/resenhagorilandia/releases/latest';

export function device({ platform = '', userAgent = '', maxTouchPoints = 0 } = {}) {
  const hint = `${platform} ${userAgent}`;
  if (/android|iphone|ipad|ipod|windows phone/i.test(hint) || (/mac/i.test(hint) && maxTouchPoints > 1)) return 'web';
  if (/windows/i.test(hint) && !/arm64|aarch64/i.test(hint)) return 'win';
  if (/mac/i.test(hint)) return 'mac';
  return 'other';
}

export function releaseFiles(data) {
  if (typeof data?.tag_name !== 'string' || !/^v?\d+\.\d+\.\d+$/.test(data.tag_name) || !Array.isArray(data.assets)) return null;
  const version = data.tag_name.replace(/^v/, '');
  const names = {
    setup: 'Resenha-Setup.exe',
    portable: `Resenha-${version}-Windows-x64.zip`,
    apple: `Resenha-${version}-mac-apple.zip`,
    intel: `Resenha-${version}-mac-intel.zip`,
  };
  const files = {};
  for (const [key, name] of Object.entries(names)) {
    const url = `${project}/releases/download/${data.tag_name}/${name}`;
    const file = data.assets.find(asset => asset?.name === name && asset.browser_download_url === url);
    if (Number.isSafeInteger(file?.size) && file.size > 0) files[key] = {url: key === 'setup' ? installer : url, size: file.size};
  }
  return { version, files };
}

const arrow = () => Object.assign(document.createElement('span'), { textContent: '↓', ariaHidden: 'true' });

async function enhanceDownloads(selected) {
  const shortcut = document.getElementById(`atalho-${selected}`);
  if (shortcut) shortcut.classList.remove('botao-secundario');

  try {
    const response = await fetch(api, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(3000) });
    if (!response.ok) return;
    const release = releaseFiles(await response.json());
    if (!release) return;
    const { version, files } = release;
    const setupLink = document.querySelector('[data-asset="setup"]');
    const setupMeta = document.querySelector('[data-meta="setup"]');
    const format = file => `Versão ${version} · ${new Intl.NumberFormat('pt-BR', {maximumFractionDigits:0}).format(file.size / 1e6)} MB`;
    if (files.setup) {
      setupLink.hidden = false;
      setupLink.textContent = 'Instalador para Windows';
      setupMeta.textContent = format(files.setup);
    } else {
      setupLink.hidden = true;
      setupMeta.textContent = 'O release mais recente ainda não oferece o instalador. Use o ZIP portátil.';
    }
    for (const key of ['portable', 'apple', 'intel']) {
      if (!files[key]) continue; // O último pacote conhecido para essa plataforma continua disponível.
      document.querySelector(`[data-asset="${key}"]`).href = files[key].url;
      document.querySelector(`[data-meta="${key}"]`).textContent = format(files[key]);
    }
    const primary = document.querySelector('[data-win-principal]');
    const win = files.setup || files.portable;
    if (win) {
      primary.href = win.url;
      document.querySelector('[data-win-meta]').textContent = format(win);
    }
    if (files.setup) {
      primary.replaceChildren('Baixar instalador para Windows ', arrow());
      document.querySelector('[data-win-ajuda]').textContent = 'Abra o Resenha-Setup.exe e siga o instalador.';
    }
  } catch {
    // Sem rede, API indisponível ou limite do GitHub: os links do HTML já funcionam.
  }
}

if (typeof document !== 'undefined') {
  const selected = device({
    platform: navigator.userAgentData?.platform,
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
  });
  const cta = document.querySelector('[data-cta]');
  if (cta) {
    if (selected === 'web') {
      cta.href = webapp;
      cta.firstChild.textContent = 'Abrir Resenha Web ';
      const secondary = cta.nextElementSibling;
      Object.assign(secondary, { href: 'baixar.html', textContent: 'Baixar no computador' });
    } else if (selected === 'win' || selected === 'mac') {
      cta.href = selected === 'win' ? 'baixar.html#windows' : 'baixar.html#mac';
      cta.firstChild.textContent = selected === 'win' ? 'Baixar para Windows ' : 'Baixar para Mac ';
    }
  } else {
    void enhanceDownloads(selected);
  }
  const target = document.getElementById(location.hash.slice(1));
  if (target?.matches('details')) target.open = true;
}
