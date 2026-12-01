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
    { id: 'temas', title: 'Um visual do seu jeito', image: `skins/thumb-${web ? 'resenha' : 'ape'}.webp`,
      text: web ? 'Mude as cores do Resenha no celular. No computador são seis temas, incluindo o Apê em 3D.' : 'Seis temas e nove paletas. No Apê em 3D, gire a sala, dê zoom e troque entre dia e noite.', tab: 'aparencia', action: 'Experimentar temas' },
    { id: 'sala', title: 'Da entrada à live', image: 'skins/news-sala.webp',
      text: 'Veja quem está na sala antes de entrar. Na sala, a barra lateral e o banner acompanham o novo layout. Abra a transmissão em “Assistir à live”. O app de celular também ganhou uma reforma.' },
    { id: 'espera', title: 'Pode deixar que a gente espera', image: 'skins/news-espera.webp',
      text: 'Se a sala estiver fechada, o Resenha espera e entra assim que alguém abrir. O repasse ajuda quando a conexão direta não dá certo.' + (windows ? ' Com sala em uso no Windows, fechar a janela deixa o app na bandeja.' : '') },
    { id: 'microfone', title: 'Como está seu microfone?', image: 'skins/news-microfone.webp',
      text: (web ? 'Teste o microfone antes da primeira call.' : 'Teste o microfone antes da primeira call ou em Configurações › Voz.') + ' Na call, use “Não estão me ouvindo?” se precisar de ajuda.', ...(!web && { tab: 'voz', action: 'Experimentar em Voz' }) },
    { id: 'conexao', title: 'O que está rolando com a conexão', image: 'skins/news-conexao.webp',
      text: 'Na call, veja ao lado de cada pessoa se a conexão é direta, passa pelo repasse ou está ruim.' },
    // Modo jogo/Ilha: fora até a Ilha ser aprovada. Para recolocar, gere um thumb com o interruptor
    // DESLIGADO em Configurações › Desempenho (skins/news-jogo.webp) e devolva este item:
    // ...(windows ? [{ id: 'jogo', title: 'Modo jogo, se você quiser', image: 'skins/news-jogo.webp',
    //   text: 'Vem desligado. Para jogar com o Resenha mais leve, ative em Configurações › Desempenho: ao focar um jogo, os efeitos visuais pausam. Voz, live e DJ continuam.' }] : []),
  ];
}
