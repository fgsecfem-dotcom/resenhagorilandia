# Como publicar uma versão

Publicar sempre precisa do ok do Felipe. Os passos 1 a 3 não publicam nada.

## Onde fica cada coisa
O repositório fica em `<ws>/work/resenhaapp`. As ferramentas ficam ao lado, em `<ws>/work/`, fora do Git:
- `electron-runtime/`: Electron comum, usado como Node e pelo electron-builder;
- `ecs-probe-20261024/runtime/`: Electron castLabs ECS 44.9.3, usado no build do Windows porque o Spotify precisa de Widevine;
- `mac-runtimes/`: Electron 44.4.5 oficial para Mac (arm64 e x64);
- `tooling/rcodesign/`: assinatura ad hoc do Mac, feita no Windows;
- `tooling/shims/`: atalho do npm.

Os builds vão para `work/build-release<N>`, `work/build-linux<N>` e `work/mac-build-<N>`. Os pacotes finais vão para `<ws>/outputs/releases-<versão>/`. `<N>` é a versão sem pontos (2.3.0 → 230).

## 1. Preparar
- Subir a versão em `package.json` e `package-lock.json` (linhas 3 e 9).
- Escrever `docs/changes/CHANGES-<versão>.md`, curto, em português, para quem usa o app.
- Testar com `sh tools/test.sh`: todos os testes têm que passar.
- Se a versão mexe no "o que mudou" do app, conferir `maybeWhatsNew` em `app/client.js`.

## 2. Gerar os pacotes
```sh
sh work/resenhaapp/tools/release/build.sh
```
O script faz, nesta ordem:
- build do Windows (ECS) e do Linux;
- assinatura EVS do Windows (`Resenha.exe.sig`), no `win-unpacked` final;
- `Resenha-Setup.exe` e ZIP do Windows, embalando os mesmos arquivos assinados, sem modificá-los;
- os 7 passos do Mac (preparar, renomear helpers, assinar e verificar);
- tar.gz do Linux.

Ao final devem existir 9 arquivos:
- `Resenha-Setup.exe`, `Resenha-<v>-Windows-x64.zip` e `SHA256SUMS.txt`;
- `Resenha-<v>-mac-apple.zip`, `Resenha-<v>-mac-intel.zip` e `SHA256SUMS-mac.txt`;
- `Resenha-<v>-linux-x64.tar.gz`, `SHA256SUMS-linux.txt` e `LEIA-ME-linux.md`.

O atualizador automático depende dos `SHA256SUMS*`. Sem eles, o app manda a pessoa baixar a versão manualmente.

### Instalador do Windows
- Precisa de Python 3.11+ e NSIS 3. Instale `makensis` no PATH ou defina `RESENHA_MAKENSIS` com o caminho completo de `makensis.exe`.
- O NSIS usa compressão LZMA e telas nativas em pt-BR com a Pipoquinha, sem baixar nada nem carregar um segundo Electron. O ZIP continua disponível para atualização automática e uso portátil.
- O destino é `%LOCALAPPDATA%\Programs\Resenha`. O Setup cria o atalho do menu Iniciar se o nome estiver livre. O da área de trabalho vem desmarcado numa instalação nova; na reinstalação ele começa marcado se o atalho pertence a esta instalação, e desmarcar remove esse atalho. Atalhos com outro destino são preservados. `Resenha-Setup.exe /S` não abre o app.
- A entrada do Windows e o desinstalador ficam fora do diretório que o atualizador troca. O registro só muda de versão após a nova janela confirmar a abertura.
- O ZIP e o Setup usam o mesmo `%APPDATA%\Resenha` e `%USERPROFILE%\.resenha`. Não é preciso copiar salas nem apagar a pasta portátil. Feche as duas versões antes de reinstalar ou desinstalar. No desinstalador, manter os dados é o padrão (inclusive em `/S`); apagar também afeta a versão portátil que use o mesmo perfil.
- Authenticode não é EVS. Sem certificado o SmartScreen pode alertar sobre um download do Setup, mesmo com EVS válida. Não desligue o SmartScreen; confira a origem e o SHA-256 da release. Quando houver certificado, use NSIS 3.09+ e faça `RESENHA_SIGNTOOL` apontar para `signtool.exe` (Windows SDK, certificado disponível no repositório do usuário). O `build.sh` chama o empacotador com `--sign-evs`: primeiro EVS no payload, depois `!uninstfinalize` no desinstalador antes de embutir, `!finalize` no Setup já montado, e só então o SHA-256 do Setup e do ZIP. Um erro em qualquer gancho aborta a entrega dos pacotes Windows. O payload do app não é re-assinado pelo NSIS. Veja a [prova local dos ganchos](../tools/release/windows/QA.md#assinatura-e-checksums-sem-certificado).

Sem sessão EVS, gere **só uma prévia local**; não a publique. O app abre, mas o Spotify não toca. Na raiz da worktree que quer testar, com Node 22+, `node_modules` instalados, NSIS 3 e a distribuição ECS x64 descompactada:

```sh
# Exemplo em Git Bash (caminhos absolutos no Windows):
export RESENHA_MAKENSIS='C:/Program Files (x86)/NSIS/makensis.exe'
python tools/release/preview-win.py --output 'C:/caminho/previa'
```

Por padrão, o ECS vem de `../ecs-probe-20261024/runtime` (44.9.3). Para outro local, passe `--ecs-dir 'C:/caminho/runtime'` e, se preciso, `--ecs-version`. A saída mostra commit, worktree, versão, caminhos do ECS/NSIS, tamanhos e SHA-256. O `win-unpacked` e arquivos intermediários são descartados mesmo se o build falhar; use uma pasta de saída sem os pacotes finais. Se o NSIS antigo não abrir um arquivo por causa do comprimento do caminho, use `--build-root` com uma pasta existente e curta. Para empacotar um `win-unpacked` que você já gerou, use `python tools/release/package-win.py --preview --source <win-unpacked> --output <previa>`.

Para um ciclo visual de teste, acrescente `--qa-profile teste-setup --qa-port 9421`: o app aberto pelo instalador usa `Resenha-teste-setup`, e a opção de apagar dados só afeta esse perfil. Essa prévia ainda usa o diretório e os atalhos normais de instalação; rode em uma conta de teste ou confirme antes que eles estão livres. A saída sem `--preview` exige `Resenha.exe.sig` e não aceita as opções de QA.

## 3. Conferir o Windows de verdade
- Em uma conta de teste, dê dois cliques em `Resenha-Setup.exe`. Confira os atalhos, versão/editor/ícone em Aplicativos instalados e se o Resenha abre e toca Spotify.
- Reinstale, aplique um update a partir do ZIP e confirme que suas salas e a entrada do Windows foram preservadas; a versão listada deve mudar. Teste também `Resenha-Setup.exe /S`.
- Desinstale testando manter e apagar os dados em ciclos separados. Confira que o programa, os atalhos e a entrada do Windows sumiram. Não use `%APPDATA%\Resenha` real do Felipe.

## 4. Rascunho da release (com ok do Felipe)
```sh
cd outputs/releases-<v>
gh release create v<v> -R fgsecfem-dotcom/resenhagorilandia --draft --title "Resenha <v>" \
  --notes-file ../../work/resenhaapp/docs/changes/CHANGES-<v>.md \
  Resenha-Setup.exe Resenha-<v>-Windows-x64.zip SHA256SUMS.txt Resenha-<v>-mac-apple.zip Resenha-<v>-mac-intel.zip \
  SHA256SUMS-mac.txt Resenha-<v>-linux-x64.tar.gz SHA256SUMS-linux.txt LEIA-ME-linux.md
```
Conferir que os 9 arquivos subiram com o mesmo SHA-256. O comando `gh release view v<v> --json assets` mostra o `digest` de cada um.

## 5. Publicar (com ok do Felipe)
```sh
gh release edit v<v> -R fgsecfem-dotcom/resenhagorilandia --draft=false --latest
```

## 6. PWA (versão para navegador e celular)
```sh
work/electron-runtime/electron.exe work/resenhaapp/pwa/build-pwa.js work/pwa-dist
```
Copiar `work/pwa-dist/` para um clone da branch `gh-pages`, fazer o commit "Resenha PWA <v>" e o push.

## Serviço de descoberta (Cloudflare)
O código fica em `signal-worker/`. Para publicar, usar `sh tools/wrangler.sh deploy`, que precisa de `wrangler login` na conta Cloudflare do Felipe. Só mexer quando a issue pedir.

## Avisos conhecidos
- O Windows mostra o aviso do SmartScreen porque o app não tem certificado pago. Isso é esperado.
- O Mac é assinado ad hoc e não é notarizado. Na primeira abertura, a pessoa precisa clicar em "Abrir Mesmo Assim".
- O Mac e o Linux são montados no Windows e ainda não foram abertos numa máquina real.
