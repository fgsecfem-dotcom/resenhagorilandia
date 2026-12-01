# QA local: portátil → Setup → atualização → desinstalação

Execute no Windows (Node 22+, Python 3.11+, NSIS 3, dependências da worktree; veja `docs/RELEASE.md`). Use uma conta de teste ou os alvos livres: o roteiro aborta antes da instalação se encontrar pasta, atalho, chave de desinstalação, staging de atualização ou perfil de QA existente. Não execute essas fixtures em uma release pública.

Na raiz da worktree, em Git Bash, com `RESENHA_MAKENSIS` configurado:

```sh
E='../_lancamento/bruna/repro'
mkdir -p "$E"
python tools/release/preview-win.py --output "$E/base"
python tools/release/windows/qa-pack.py "$E/base/Resenha-2.5.0-Windows-x64.zip" "$E/ciclo"
node tools/release/windows/qa-cycle.cjs "$E/ciclo" "$E" > "$E/ciclo.log" 2>&1
```

As duas fixtures usam o mesmo Electron e o código da worktree; só `package.json` sobe a versão da segunda. A costura em cópias de `main.js` e `update-manager.js` exige o perfil `bruna-setup-lanc-2`, aponta a descoberta para `127.0.0.1:9422`, repassa `--remote-debugging-port` no relançamento do updater e limita o host QA a HTTP em `9423`. A trava no ACK testa o timeout real e o ordenamento do registro. Nenhuma costura entra no Setup normal. Não há mock do helper, download, ZIP, extração, processo Electron ou HKCU.

O log inclui o `roomId` da sala, a sequência HTTP, as leituras de `DisplayVersion` do HKCU, o marcador ACK e os snapshots antes/depois. O primeiro 2.5.1 fica sem ACK e é revertido. A segunda tentativa libera o mesmo ACK depois de observar o HKCU ainda em 2.5.0. O roteiro checa que `/S` manteve os dados e não tocou no ZIP, então limpa só as cópias, os perfis e os processos de QA. Os pacotes e prints no diretório de saída permanecem para auditoria.

## Atalhos no Setup completo

Gere `preview-win.py --output <pasta-curta-nova> --qa-profile bruna-setup-r3 --qa-port 9421` e use uma conta de teste ou confirme que as pastas, atalhos, HKCU e perfil QA estão livres. Instale com a opção da área de trabalho marcada. No desinstalador gráfico, mantenha os dados; bloqueie a exclusão de um `.lnk` de cada vez com `CreateFileW(GENERIC_READ, FILE_SHARE_READ)`. Cada tentativa deve devolver código 2 no filho NSIS e manter os dois atalhos byte a byte, o app e a entrada do Windows. Solte os bloqueios e repita: ambos saem. Na reinstalação gráfica, desmarque a caixa inicialmente marcada: código 0, atalho próprio do desktop removido e o do menu preservado. Repita com os dois atalhos apontando para outro executável: os arquivos devem ficar intactos; o Setup informa o conflito no menu. O roteiro e os logs nativos estão em `_lancamento/bruna/R3-atalhos*` no workspace de lançamento.

## Assinatura e checksums sem certificado

Use um ZIP Windows **completo da prévia** (sem assinatura), o `makensis.exe` do cache 3.04 e o `makensis.exe` portátil de [NSIS 3.11](https://sourceforge.net/projects/nsis/files/NSIS%203/3.11/). Não precisa instalar o compilador: extraia `nsis-3.11.zip` (SHA-256 `c7d27f780ddb6cffb4730138cd1591e841f4b7edb155856901cdf5f214394fa1`) e use o executável da raiz. Em Git Bash, a partir da worktree, com caminhos locais e pastas existentes:

```sh
python -B tools/release/windows/qa-signing.py \
  '<previa>/Resenha-2.5.0-Windows-x64.zip' '<nsis-3.11>/makensis.exe' \
  '<nsis-cache-3.04>/makensis.exe' '<evidencias>/assinatura.jsonl' --build-root ..
```

O 3.04 devolve `Invalid command: "!uninstfinalize"`; serve para a prévia sem Authenticode. No 3.11, o roteiro chama a mesma função de empacotamento que `package-win.py` usa no `build.sh` e faz o NSIS chamar um assinador que modifica os bytes dos dois EXEs e registra seus hashes. O teste positivo confere o SHA-256 final com leitura independente, o hash anterior ao gancho e todos os arquivos do ZIP contra a árvore do payload. Os negativos usam payload reduzido e fazem cada gancho devolver 23 a seu turno: o NSIS aborta, e não saem Setup, ZIP nem SHA256SUMS. Tudo fica em temporários descartados; o JSONL permanece. Não há assinatura válida, teste de SmartScreen nem publicação.

## Ciclo gráfico (`qa-modern.py`): só com Setup `--qa-isolate`

O roteiro gráfico instala, reinstala e desinstala de verdade. **Só rode com um Setup gerado com `--qa-isolate`** (pasta `Resenha-instalador-*`, atalhos, Registro e perfil próprios). O Setup de produção instala em `%LOCALAPPDATA%\Programs\Resenha`, a instalação real; o roteiro recusa esse Setup (`Este Setup não é --qa-isolate`), mas nunca o use por conta própria.

Dependências do roteiro (Windows): `python -m pip install -r tools/release/windows/requirements-qa.txt` (`comtypes`, `pillow`), de preferência num venv descartável.

```sh
python tools/release/preview-win.py --output "$E/setup-qa" --qa-profile instalador-nome --qa-port 9551 --qa-isolate
python tools/release/windows/qa-modern.py "$E/setup-qa/Resenha-Setup.exe" "$E/setup-qa/Resenha-3.0.0-Windows-x64.zip" "$E/ciclo" --profile instalador-nome --port 9551 > "$E/ciclo.log" 2>&1
```

Nesse modo a chave do protocolo é a semeada `resenha-<perfil>`: prova o código de remoção, não a chave real.

### Chave real `resenha://` e avisos do Windows (`--qa-real-keys` + `--real-keys`)

O Electron só grava `HKCU\Software\Classesesenha` (não aceita outro nome). Para provar o ciclo real (o app grava, o desinstalador apaga) use o Setup isolado **com** `--qa-real-keys` (a pasta continua isolada, mas o desinstalador apaga `resenha` e as chaves de avisos `br.com.resenha.app` e `com.lucas.resenha`) e rode o roteiro com `--real-keys`:

```sh
python tools/release/preview-win.py --output "$E/setup-chave" --qa-profile instalador-chave --qa-port 9551 --qa-isolate --qa-real-keys
python tools/release/windows/qa-modern.py "$E/setup-chave/Resenha-Setup.exe" "$E/setup-chave/Resenha-3.0.0-Windows-x64.zip" "$E/ciclo-chave" --profile instalador-chave --port 9551 --real-keys
```

O roteiro exporta as três chaves (`backup-*.reg` na pasta de evidências) antes de tudo, abre o app instalado com `RESENHA_TEST_PROTOCOL=1` e `RESENHA_TEST_IDENTITY=1` (só valem com `--profile`), confere que o **app** gravou o comando apontando para o `Resenha.exe` isolado e migrou o aviso do id antigo para o novo, desinstala, confere que as três chaves sumiram e, no `finally`, restaura o que existia. Se o roteiro morrer no meio, importe os `.reg` da pasta de evidências. Rode com o Resenha do Felipe fechado ou não: o roteiro não toca nos atalhos nem nos dados dele, mas a chave `resenha` é a dele durante os minutos do teste.
