export function roomCode(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 9) return '';
  const match = /^([a-z0-9]{4})-?([a-z0-9]{4})(?![\s\S])/i.exec(value);
  return match ? `${match[1]}-${match[2]}`.toUpperCase() : '';
}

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
