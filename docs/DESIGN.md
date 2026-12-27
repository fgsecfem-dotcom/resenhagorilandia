# Design do Resenha

App de voz, câmera, transmissão e conversa entre amigos. A referência são os apps nativos do Mac e do iPhone. A prioridade é acompanhar a call ou o jogo e encontrar os controles sem interromper a conversa.

## Um sistema, nove cores

- `app/system.css` define tipografia, campos, botões, foco e movimento. Use a fonte do sistema nos aparelhos Apple e Figtree local nos demais. Corpo de 13 px no computador, títulos de 15 a 20 px, pesos 400, 500 e 600. Ícones de `app/icons.js` e Pipoquinha Quentinha por padrão. Respeite as marcas de terceiros.
- Alturas de 22, 28 e 32 px (`--small`, `--control` e `--large`). Raios de 6, 10 e 14 px para controle, grupo e folha. Desconte o respiro do raio interno. Separe áreas com espaço, material e linhas finas. Reserve sombra para o que flutua.
- `app/themes.js` gera os tons de superfície, texto, destaque e foco em OKLCH. Use `--bg-main`, `--bg-side`, `--bg-panel` e `--bg-float` para as superfícies. Texto com contraste mínimo de 4,5∶1 e ícones, foco e bordas de controle com 3∶1. A cor de uma pessoa precisa ser legível sobre a superfície onde aparece.
- Resenha é o único tema. Automático acompanha o sistema com Lona no claro e Pipoca no escuro. As outras cores são Musgo, Petróleo, Vinho, Marinho, Cacau, Mármore e Gelo. As amostras vêm dos mesmos tokens da janela. Preserve as chaves e a migração de preferências antigas por `savedTheme`.
- A seleção é neutra (`--active`), uma por lista, e a aba marcada usa `--seg`. A cor da paleta fica para foco, ação principal e ícone do canal em que você está. No dock, ligado é o botão invertido e mudo é vermelho com risco.
- Use `--ease-out` e `--dur-*`. Clique em 120 ms, menu em 150 ms, saída em 200 ms, janela em 250 ms e reorganização por FLIP em até 350 ms. Respeite Reduzir animações do app e do sistema. Sem quique, zoom ao passar o mouse, animação em repouso ou desfoque durante a live.

## Telas e comportamento

- Na primeira abertura, nome, foto e escolha opcional da paleta ficam juntos. No Início, Entrar e Criar sala dividem um seletor. Salas salvas ficam numa lista. Novidades só para quem atualizou, depois das salas, sem tomar o foco e com fechamento em um clique.
- Na sala, canais e pessoas à esquerda, barra de ferramentas no topo, Chat e DMs à direita. A casa volta ao Início sem encerrar a call. Preserve capa, ícone e cor da sala, além do perfil, recado, banner e efeitos de nome.
- Voz em círculos, câmera em 16∶9, espelhada só para a própria pessoa. Live na proporção da fonte, inteira e sem corte. Participantes abaixo do vídeo, com controle de visibilidade no topo. O chat não cobre o vídeo. Preserve os controles de tela cheia e o dock central.
- Configurações usa navegação fixa e listas agrupadas. Descrição à esquerda, controle à direita. Opções dependentes ficam visíveis, recuadas e bloqueadas quando inaplicáveis. Na web, Voltar restaura o foco na seção de origem.

## Plataformas

- Windows mantém os controles à direita e a janela tem canto arredondado: no 11 é o do sistema (janela opaca), no 10 é recorte do CSS (`.win-round`). No Mac reserve x 10–62 e y 8–20 para as bolinhas nativas, inclusive na lateral recolhida.
- Navegador e tablet a partir de 760 × 561 px usam lateral e conteúdo. Com pouco espaço, abrir o chat durante a live cede a coluna dos canais à conversa.
- Celular usa abas embaixo ou ao lado em paisagem. Reserve as áreas seguras e acompanhe o teclado. Alvos de 44 px e campos de pelo menos 16 px no toque. Priorize a transmissão em paisagem.
- Revise capturas reais com perfil isolado. Confira janela mínima, escalas de 85 a 125%, nomes longos, até dez pessoas, teclado, claro, escuro e contraste. Se a direção estiver aberta, mostre duas ou três alternativas ao Felipe antes de escolher.

## O que Felipe já rejeitou

Trocar apenas as cores, copiar paletas sem contexto, usar fotos de paisagem como fundo ou dar ao app aparência de painel corporativo com botões quadrados. Evite também brilho que segue o mouse, pílula que persegue o cursor, neon, pulsação, grão, horizonte luminoso, degradês decorativos, vidro por toda parte, etiquetas sem função, cartões aninhados e texto de marketing.
