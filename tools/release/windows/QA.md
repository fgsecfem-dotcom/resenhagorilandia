# QA local: portátil → Setup → atualização → desinstalação

Execute no Windows (Node 22+, Python 3.11+, NSIS 3, dependências da worktree e ECS; veja `docs/RELEASE.md`). Use uma conta de teste ou os alvos livres: o roteiro aborta antes da instalação se encontrar pasta, atalho, chave de desinstalação, staging de atualização ou perfil de QA existente. Não execute essas fixtures em uma release pública.

Na raiz da worktree, em Git Bash, com `RESENHA_MAKENSIS` configurado:

```sh
E='../_lancamento/bruna/repro'
mkdir -p "$E"
python tools/release/preview-win.py --output "$E/base"
python tools/release/windows/qa-pack.py "$E/base/Resenha-2.5.0-Windows-x64.zip" "$E/ciclo"
node tools/release/windows/qa-cycle.cjs "$E/ciclo" "$E" > "$E/ciclo.log" 2>&1
```

As duas fixtures usam o mesmo ECS e o código da worktree; só `package.json` sobe a versão da segunda. A costura em cópias de `main.js` e `update-manager.js` exige o perfil `bruna-setup-lanc-2`, aponta a descoberta para `127.0.0.1:9422`, repassa `--remote-debugging-port` no relançamento do updater e limita o host QA a HTTP em `9423`. A trava no ACK testa o timeout real e o ordenamento do registro. Nenhuma costura entra no Setup normal. Não há mock do helper, download, ZIP, extração, processo Electron ou HKCU.

O log inclui o `roomId` da sala, a sequência HTTP, as leituras de `DisplayVersion` do HKCU, o marcador ACK e os snapshots antes/depois. O primeiro 2.5.1 fica sem ACK e é revertido. A segunda tentativa libera o mesmo ACK depois de observar o HKCU ainda em 2.5.0. O roteiro checa que `/S` manteve os dados e não tocou no ZIP, então limpa só as cópias, os perfis e os processos de QA. Os pacotes e prints no diretório de saída permanecem para auditoria.

## Atalhos no Setup completo

Gere `preview-win.py --output <pasta-curta-nova> --qa-profile bruna-setup-r3 --qa-port 9421` e use uma conta de teste ou confirme que as pastas, atalhos, HKCU e perfil QA estão livres. Instale com a opção da área de trabalho marcada. No desinstalador gráfico, mantenha os dados; bloqueie a exclusão de um `.lnk` de cada vez com `CreateFileW(GENERIC_READ, FILE_SHARE_READ)`. Cada tentativa deve devolver código 2 no filho NSIS e manter os dois atalhos byte a byte, o app e a entrada do Windows. Solte os bloqueios e repita: ambos saem. Na reinstalação gráfica, desmarque a caixa inicialmente marcada: código 0, atalho próprio do desktop removido e o do menu preservado. Repita com os dois atalhos apontando para outro executável: os arquivos devem ficar intactos; o Setup informa o conflito no menu. O roteiro e os logs nativos estão em `_lancamento/bruna/R3-atalhos*` no workspace de lançamento.
