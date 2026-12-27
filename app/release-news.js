export function isRelease30(version) {
  return /^v?3\.0\.\d+(?:[-+][\w.+-]+)?$/.test(version || '');
}

export function consumeReleaseNews(storage, version, hadProfile) {
  if (!isRelease30(version) || storage.get('whatsNew3Seen', false)) return false;
  const seen = storage.get('whatsNewSeen', null);
  // A 2.5 no celular ainda não gravava versão; o perfil já salvo é a pista da migração.
  const returning = seen ? /^v?[12]\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(seen) : hadProfile;
  return storage.set('whatsNew3Seen', true) && returning;
}

export function releaseNews(platform) {
  const web = platform === 'web', windows = platform === 'win32';
  return [
    { id: 'temas', title: 'Cores do Resenha', image: 'icon.png',
      text: 'Escolha uma das nove paletas ou acompanhe o modo claro e escuro do sistema.', tab: 'aparencia', action: 'Escolher cor' },
    { id: 'sala', title: 'Da entrada à live', image: 'news/news-sala.webp',
      text: 'Veja quem está na sala antes de entrar. Na sala, a barra lateral e o banner acompanham o novo layout. Abra a transmissão em “Assistir à live”. O app de celular também ganhou uma reforma.' },
    { id: 'espera', title: 'Pode deixar que a gente espera', image: 'news/news-espera.webp',
      text: 'Se a sala estiver fechada, o Resenha espera e entra assim que alguém abrir. O repasse ajuda quando a conexão direta não dá certo.' + (windows ? ' Com sala em uso no Windows, fechar a janela deixa o app na bandeja.' : '') },
    { id: 'microfone', title: 'Como está seu microfone?', image: 'news/news-microfone.webp',
      text: (web ? 'Teste o microfone antes da primeira call.' : 'Teste o microfone antes da primeira call ou em Configurações › Voz.') + ' Na call, use “Não estão me ouvindo?” se precisar de ajuda.', ...(!web && { tab: 'voz', action: 'Experimentar em Voz' }) },
    { id: 'conexao', title: 'O que está rolando com a conexão', image: 'news/news-conexao.webp',
      text: 'Na call, veja ao lado de cada pessoa se a conexão é direta, passa pelo repasse ou está ruim.' },
    ...(windows ? [{ id: 'jogo', title: 'Modo jogo', image: 'news/news-jogo.webp',
      text: 'Ao focar um jogo, o Resenha pausa os efeitos visuais e dá prioridade ao jogo. Voz e live continuam. Vem ligado; dá para desligar em Configurações › Desempenho.', tab: 'desempenho', action: 'Ver em Desempenho' }] : []),
  ];
}
