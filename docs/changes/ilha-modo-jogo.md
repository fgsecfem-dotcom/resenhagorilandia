# Ilha e modo jogo (Windows)

- **Configurações › Desempenho › Modo jogo automático** vem **desligado** (opt-in; o gate de FPS no Path of Exile 2 ainda não passou). Com ele e a ilha desligados não existe leitor Win32. Ao focar um jogo, o Resenha adia a coleta anônima, pausa os visuais e reduz a prioridade apenas da janela principal. Voz, live e DJ continuam. Ao mudar de programa, o Resenha retoma a aparência anterior.
- **Overlay no jogo** continua opcional. Para um jogo não reconhecido, adicione o executável em **Meus jogos**; isso ajuda tanto a ilha quanto o modo jogo. A opção de mostrar a ilha em qualquer tela cheia não transforma outros programas em jogos.
- Se a ilha não aparecer na tela cheia exclusiva, use uma janela sem bordas. A ilha é uma janela do próprio Resenha; não carrega DLL no jogo nem instala gancho de teclado. O leitor do atalho de microfone é separado.

## Conferir antes de fechar a versão

1. Em um perfil de teste, deixe a ilha desligada, entre na call e abra um jogo reconhecido. Em Desempenho, confirme o estado ativo sem trocar o foco do jogo, por exemplo pela janela em um segundo monitor. Ao voltar para o Resenha, o estado deve apagar. Repita com a opção desligada e com Reduzir animações ligado.
2. Ative a ilha, conclua o treino, segure a tecla e arraste a alça para um canto. Alterne entre dois jogos e entre monitores com escalas diferentes; confira a tecla, as posições e a live recebida durante a troca de foco. Em caso de conflito, troque a tecla.
3. O leitor do Windows está em `overlay/foreground.cs`. Para recompilar, execute `tools/build-island-helper.ps1` no PowerShell. O pacote Windows deve conter `resources/app/overlay/foreground.exe`, junto ao restante do overlay. Valide a abertura desse executável no pacote final.
