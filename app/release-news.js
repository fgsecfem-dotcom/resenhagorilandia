export function isRelease31(version) {
  return /^v?3\.1\.\d+(?:[-+][\w.+-]+)?$/.test(version || '');
}

export function consumeReleaseNews(storage, version, hadProfile) {
  if (!isRelease31(version) || storage.get('whatsNew31Seen', false)) return false;
  const seen = storage.get('whatsNewSeen', null);
  // A 3.0 e a 2.5 no celular não gravam a versão; o perfil já salvo é a pista de que a pessoa atualizou.
  const returning = seen ? /^v?(?:[12]\.\d+|3\.0)\.\d+(?:[-+][\w.+-]+)?$/.test(seen) : hadProfile;
  return storage.set('whatsNew31Seen', true) && returning;
}

export function releaseNews() {
  return [
    { id: 'visual', title: 'Visual novo', image: 'news/news-visual.webp',
      text: 'O Resenha foi redesenhado: início, sala, chat, live e configurações. Suas salas e seu perfil continuam no lugar.' },
    { id: 'camera', title: 'Ligar a câmera', image: 'news/news-camera.webp',
      text: 'Na call, toque no botão de câmera. Funciona junto com a live. Quem abriu a sala também precisa estar na 3.1.' },
    { id: 'cores', title: 'Um tema, nove cores', image: 'news/news-cores.webp',
      text: 'Os outros temas saíram e quem usava um deles foi para a cor mais parecida. O Automático acompanha o modo claro e escuro do sistema.', tab: 'aparencia', action: 'Escolher cor' },
  ];
}
