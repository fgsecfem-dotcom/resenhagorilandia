export const roomCode = (s) => /^[a-z0-9]{4}-?[a-z0-9]{4}$/i.test(s) ? s.toUpperCase().replace(/^(....)-?/, '$1-') : '';

export const shareInvite = (value) => {
  const code = roomCode(value);
  return code ? 'https://resenhaapp.pages.dev/entrar#' + code : '';
};

export function inviteCode(value) {
  const raw = String(value || '').trim();
  const direct = roomCode(raw);
  if (direct) return direct;
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    let decoded = '';
    try { decoded = decodeURIComponent(url.hash.slice(1)); } catch {}
    return roomCode(decoded) || roomCode(url.searchParams.get('c') || '');
  } catch { return ''; }
}
