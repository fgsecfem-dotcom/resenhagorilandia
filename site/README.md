# Site do Resenha

Landing (`index.html`), downloads (`baixar.html`) e `404.html`. HTML, CSS e um módulo JS opcional; sem dependências para servir e sem etapa de build. O site não é o app web: **Resenha Web** continua em `https://fgsecfem-dotcom.github.io/resenhagorilandia/`.

## Rodar localmente

Cloudflare Pages serve `entrar.html` em `/entrar`. Inclua `entrar.html`, `entrar.js` e `privacidade.html` em uploads manuais. O código fica no fragmento, fora da requisição HTTP.

Na raiz do repositório:

```sh
python3 -m http.server 9411 --bind 127.0.0.1 --directory site
```

Abra `http://127.0.0.1:9411/` e `http://127.0.0.1:9411/baixar.html`. Para ver o layout do erro nesse servidor simples, abra `/404.html`; ele não serve a página personalizada em URLs inexistentes. O link de volta da página 404 depende do caminho público configurado abaixo.

```sh
node --check site/download.mjs
node --test site/tests/download.test.mjs
npx lighthouse http://127.0.0.1:9411/ --output=html --output-path=./lighthouse.html
```

## Antes de publicar

1. Confirme o endereço público com o Felipe. Nos arquivos `index.html` e `baixar.html`, ajuste `canonical`, `og:url`, `og:image` e `twitter:image` para URLs HTTPS absolutas do endereço escolhido (inclusive um eventual prefixo). Não troque os links do **Resenha Web**. No `404.html`, ajuste o `href` do botão de volta para o caminho absoluto da landing (`/` se ficar na raiz, `/nome-do-repo/` se for um site de projeto do GitHub).
2. Confira no GitHub qual é o release público mais recente. O navegador lê a versão e os tamanhos da API pública na página de downloads, sem credenciais. Com API fora do ar, sem JS ou se uma plataforma não tiver pacote no release atual, os links e tamanhos do último release conhecido continuam no HTML. Para atualizar esse fallback, edite os links e as linhas de versão e tamanho em `baixar.html` e os valores do teste. Use MB decimais (`bytes / 1.000.000`, arredondados).
3. Confirme que `Resenha-Setup.exe` está anexado ao release que o GitHub marca como **Latest**. O botão do Windows usa `https://github.com/fgsecfem-dotcom/resenhagorilandia/releases/latest/download/Resenha-Setup.exe` quando a API confirma o instalador; caso contrário oferece o ZIP. Depois que o instalador estiver publicado e verificado, pode-se colocá-lo também como a opção principal do HTML, preservando o ZIP na lista. Não altere o nome do instalador ou retire o ZIP do release: ele também é usado pelo atualizador do app.
4. Confira o link do Resenha Web, o ZIP de cada tipo de Mac e o ZIP portátil. Teste o teclado, o modo sem JS e uma URL inventada em um subdiretório (o host deve responder HTTP 404). Confirme que `assets/resenha-social.jpg` abre sem login no URL usado pelas redes sociais.

Abaixo dos 200 KB de transferência inicial, o orçamento inclui HTML, CSS, JS, fonte, marca e a captura da primeira dobra. A captura de live usa `loading="lazy"` com AVIF, WebP e JPEG; alguns navegadores começam a baixá-la antes de o visitante rolar.

## GitHub Pages

Use um projeto separado para o site ou um domínio próprio. O `gh-pages` de `resenhagorilandia` já serve o app web; não substitua a raiz nem o service worker por estes arquivos. Em **Settings → Pages**, use **GitHub Actions** e configure `actions/upload-pages-artifact` para `site/` (ou para uma pasta com apenas `index.html`, `baixar.html`, `404.html`, `estilo.css`, `download.mjs`, `assets/` e `.nojekyll`). O `actions/deploy-pages` pode ficar restrito a disparo manual. `404.html` precisa estar na raiz do artefato. Em publicação por branch, copie esses mesmos arquivos para a raiz da branch de publicação do projeto do site, com `.nojekyll` para servi-los sem Jekyll.

## Cloudflare Pages

Em **Workers & Pages → Create → Pages**, conecte o repositório e selecione **None** como framework, deixe o comando de build em branco e use `site` como pasta de saída. Para upload direto, use a mesma seleção de arquivos acima. O `404.html` na raiz faz o Pages servir erro real em vez de tratar o projeto como uma SPA. Se usar um domínio próprio, configure-o em **Custom domains** e use-o também nos metadados.

## Imagens e fonte

As imagens são capturas CDP do Electron (prévia 3.0.1), em uma sala de teste de verdade com dois convidados. Foi usado um sinal de microfone de teste e um canvas de quebra-blocos transmitido e recebido em WebRTC. O código de convite foi ocultado antes da captura. A capa social usa a captura de voz. A Pipoquinha vem de `app/icon256.png`. Figtree (Latin WOFF2 do Google Fonts) é servida localmente sob [SIL Open Font License](assets/Figtree-OFL.txt).
