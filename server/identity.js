// Identidade do Resenha no Windows (AppUserModelID). Até a 2.5 era `com.lucas.resenha`, id do antigo dono;
// desde a 3.0 é `br.com.resenha.app`. A pasta de dados NÃO muda: o Electron a deriva do productName ("Resenha").
// Quem atualiza ganha, no primeiro uso da 3.0: atalhos (menu Iniciar, área de trabalho, fixado na barra) com o id novo
// e a preferência de avisos do Windows copiada do id antigo (a chave antiga é apagada).
const APP_ID = 'br.com.resenha.app';
const LEGACY_APP_ID = 'com.lucas.resenha';
const NOTIFY_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings\\';

function appUserModelId(isPackaged) { return isPackaged ? APP_ID : APP_ID + '.dev'; }

// O que falta num atalho do próprio app (alvo = este exe) para ficar com o ícone e o id atuais; null se nada.
function linkUpdate(link, exe, icon, appId = APP_ID) {
  if (!link || String(link.target || '').toLowerCase() !== String(exe).toLowerCase()) return null;
  const patch = {};
  if (String(link.icon || '').toLowerCase() !== String(icon).toLowerCase()) Object.assign(patch, { icon, iconIndex: 0 });
  if (link.appUserModelId !== appId) patch.appUserModelId = appId;
  return Object.keys(patch).length ? patch : null;
}

// `reg(args)` roda o reg.exe e devolve { code, out }. Quem desligou os avisos do Resenha continua sem avisos.
async function migrateNotifications(reg, { legacy = LEGACY_APP_ID, current = APP_ID } = {}) {
  const old = await reg(['query', NOTIFY_KEY + legacy]);
  if (old.code !== 0) return { migrated: false, removed: false };
  const was = await reg(['query', NOTIFY_KEY + legacy, '/v', 'Enabled']);
  let migrated = false;
  if (was.code === 0 && /Enabled\s+REG_DWORD\s+0x0\b/i.test(was.out)) {
    const now = await reg(['query', NOTIFY_KEY + current, '/v', 'Enabled']);
    if (now.code !== 0) migrated = (await reg(['add', NOTIFY_KEY + current, '/v', 'Enabled', '/t', 'REG_DWORD', '/d', '0', '/f'])).code === 0;
  }
  const removed = (await reg(['delete', NOTIFY_KEY + legacy, '/f'])).code === 0;
  return { migrated, removed };
}

module.exports = { APP_ID, LEGACY_APP_ID, NOTIFY_KEY, appUserModelId, linkUpdate, migrateNotifications };
