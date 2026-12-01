; NSIS 3 Unicode. Até no modo silencioso tudo fica no usuário atual.
Unicode true
ManifestDPIAware true
RequestExecutionLevel user
SetCompressor /SOLID lzma
AutoCloseWindow true
ShowInstDetails nevershow
ShowUninstDetails nevershow
Name "Resenha"
OutFile "${SETUP}"
InstallDir "$LOCALAPPDATA\Programs\Resenha"
BrandingText "Resenha"
VIProductVersion "${FILE_VERSION}"
VIAddVersionKey /LANG=1046 "ProductName" "Resenha"
VIAddVersionKey /LANG=1046 "FileDescription" "Instalador do Resenha"
VIAddVersionKey /LANG=1046 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1046 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1046 "CompanyName" "${PUBLISHER}"
VIAddVersionKey /LANG=1046 "LegalCopyright" "${PUBLISHER}"

!ifdef SIGNTOOL
  ; Assina só os dois executáveis do NSIS, sem tocar nos arquivos do app.
  !uninstfinalize '"${SIGNTOOL}" sign /a /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 "%1"' = 0
  !finalize '"${SIGNTOOL}" sign /a /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 "%1"' = 0
!endif

!include "MUI2.nsh"
!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "WinMessages.nsh"
!include "x64.nsh"
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\Resenha"
!define BIN_DIR "$LOCALAPPDATA\Programs\Resenha"
!define UNINSTALLER "$LOCALAPPDATA\Programs\Resenha-Desinstalar.exe"
!define START_LINK "$SMPROGRAMS\Resenha\Resenha.lnk"
!define DESKTOP_LINK "$DESKTOP\Resenha.lnk"
!ifdef QA_PROFILE
  !define PROFILE_SUFFIX "-${QA_PROFILE}"
  !define APP_ARGS "--profile=${QA_PROFILE} --remote-debugging-port=${QA_PORT}"
!else
  !define PROFILE_SUFFIX ""
  !define APP_ARGS ""
!endif

Var Choice
Var Checked
Var Dialog
Var Pic
Var HeadingFont
Var Stage
Var Previous
Var InstallError
Var OldUninstaller
Var NewUninstaller
Var NewPayload
Var Registered
Var NewStart
Var NewDesktop
Var NewStartDir
Var StartOccupied
Var SavedStart
Var SavedDesktop
Var LinkRollbackFailed
Var DataLocal
Var DataHome
Var ReportHandle
Var ReportPath
Var ReportWriteFailed

Page custom InstallPage InstallChoice
!define MUI_PAGE_HEADER_TEXT "Instalando o Resenha"
!define MUI_PAGE_HEADER_SUBTEXT "Só um instante. Suas salas e seu perfil não serão alterados."
!define MUI_PAGE_CUSTOMFUNCTION_SHOW InstallProgress
!insertmacro MUI_PAGE_INSTFILES
UninstPage custom un.RemovePage un.RemoveChoice
!define MUI_PAGE_HEADER_TEXT "Desinstalando o Resenha"
!define MUI_PAGE_HEADER_SUBTEXT "Removendo o aplicativo e os atalhos deste usuário."
!define MUI_PAGE_CUSTOMFUNCTION_SHOW un.RemoveProgress
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"

!macro TEXT X Y WIDTH HEIGHT VALUE
  ; Sem WS_EX_TRANSPARENT: o texto também é pintado quando a janela está ao fundo.
  nsDialogs::CreateControl STATIC ${WS_VISIBLE}|${WS_CHILD}|${WS_CLIPSIBLINGS} 0 ${X} ${Y} ${WIDTH} ${HEIGHT} "${VALUE}"
!macroend

!macro WELCOME_FRAME LABEL TITLE DETAIL
  nsDialogs::Create 1018
  Pop $Dialog
  ${If} $Dialog == error
    Abort
  ${EndIf}
  SetCtlColors $Dialog "" 232222
  InitPluginsDir
  File /oname=$PLUGINSDIR\pipoca.ico "${ICON}"
  ${NSD_CreateIcon} 14u 11u 24u 24u ""
  Pop $0
  ${NSD_SetIcon} $0 "$PLUGINSDIR\pipoca.ico" $Pic
  SetCtlColors $0 F6F4F2 232222
  !insertmacro TEXT 45u 15u 228u 13u "${LABEL}"
  Pop $0
  SetCtlColors $0 F4AE7B 232222
  !insertmacro TEXT 14u 41u 274u 24u "${TITLE}"
  Pop $0
  CreateFont $HeadingFont "Segoe UI" 17 600
  SendMessage $0 ${WM_SETFONT} $HeadingFont 1
  SetCtlColors $0 F6F4F2 232222
  !insertmacro TEXT 14u 71u 271u 25u "${DETAIL}"
  Pop $0
  SetCtlColors $0 DBD5D0 232222
!macroend

!macro PROGRESS_FRAME COPY
  FindWindow $0 "#32770" "" $HWNDPARENT
  SetCtlColors $0 "" 232222
  GetDlgItem $1 $0 1006 ; texto de estado no diálogo InstFiles do NSIS
  SetCtlColors $1 F6F4F2 232222
  SendMessage $1 ${WM_SETTEXT} 0 "STR:${COPY}"
  GetDlgItem $1 $0 1004 ; barra de progresso nativa
  System::Call 'uxtheme::SetWindowTheme(p $1, w " ", w " ")'
  SendMessage $1 0x2001 0 0x0043474E ; PBM_SETBKCOLOR, COLORREF em BGR
  SendMessage $1 0x0409 0 0x007BAEF4 ; PBM_SETBARCOLOR
!macroend

Function InstallProgress
  !insertmacro PROGRESS_FRAME "Copiando os arquivos do Resenha…"
FunctionEnd

Function un.RemoveProgress
  !insertmacro PROGRESS_FRAME "Removendo os arquivos do Resenha…"
FunctionEnd

Function un.RemoveStatus
  FindWindow $0 "#32770" "" $HWNDPARENT
  GetDlgItem $1 $0 1006
  SendMessage $1 ${WM_SETTEXT} 0 "STR:$InstallError"
FunctionEnd

; Escreve os caminhos que ainda existem. Não atravessa links/junções.
Function un.ListRemaining
  Exch $0
  Push $1
  Push $2
  Push $3
  System::Call 'kernel32::GetFileAttributesW(w r0)i.r3'
  ${If} $3 != -1
    ClearErrors
    FileWriteUTF16LE $ReportHandle "$0$\n"
    ${If} ${Errors}
      StrCpy $ReportWriteFailed 1
    ${EndIf}
    IntOp $1 $3 & 0x410
    ${If} $1 == 16
      FindFirst $1 $2 "$0\*"
      ${DoWhile} $2 != ""
        ${If} $2 != "."
        ${AndIf} $2 != ".."
          Push "$0\$2"
          Call un.ListRemaining
        ${EndIf}
        FindNext $1 $2
      ${Loop}
      FindClose $1
    ${EndIf}
  ${EndIf}
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function un.RemoveData
  StrCpy $DataLocal "$APPDATA\Resenha${PROFILE_SUFFIX}"
  StrCpy $DataHome ""
  ReadEnvStr $0 "USERPROFILE"
  ${If} $0 != ""
    StrCpy $DataHome "$0\.resenha${PROFILE_SUFFIX}"
  ${EndIf}
  ${If} ${FileExists} "$DataLocal"
    RMDir /r "$DataLocal"
  ${EndIf}
  ${If} $DataHome != ""
  ${AndIf} ${FileExists} "$DataHome"
    RMDir /r "$DataHome"
  ${EndIf}
  ${If} ${FileExists} "$DataLocal"
  ${OrIf} ${FileExists} "$DataHome"
    ; Deixa o desinstalador e a entrada do Windows disponíveis para repetir.
    StrCpy $InstallError "Ainda há dados do Resenha neste PC."
    StrCpy $ReportPath ""
    ClearErrors
    GetTempFileName $0 "$TEMP"
    ${IfNot} ${Errors}
      Rename "$0" "$0-Resenha-dados.txt"
      ${IfNot} ${Errors}
        StrCpy $ReportPath "$0-Resenha-dados.txt"
        ClearErrors
        FileOpen $ReportHandle "$ReportPath" w
        ${IfNot} ${Errors}
          FileWriteUTF16LE /BOM $ReportHandle "Dados do Resenha que não foram apagados:$\n"
          ${If} ${Errors}
            StrCpy $ReportWriteFailed 1
          ${EndIf}
          Push "$DataLocal"
          Call un.ListRemaining
          ${If} $DataHome != ""
            Push "$DataHome"
            Call un.ListRemaining
          ${EndIf}
          FileClose $ReportHandle
          ${If} $ReportWriteFailed == 1
            Delete "$ReportPath"
            StrCpy $ReportPath ""
          ${EndIf}
          Return
        ${EndIf}
        Delete "$ReportPath"
      ${Else}
        Delete "$0"
      ${EndIf}
      StrCpy $ReportPath ""
    ${EndIf}
  ${EndIf}
FunctionEnd

; Verifica o destino gravado sem chamar Resolve (que poderia seguir/alterar o atalho).
; Na pilha: 1 deste Setup, 0 de outro destino, 2 se não foi possível ler.
!macro LinkCheck PREFIX
Function ${PREFIX}OwnLink
  Exch $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  StrCpy $5 2
  System::Call 'ole32::CoInitializeEx(p 0,i 2)i.r4'
  System::Call 'ole32::CoCreateInstance(g "{00021401-0000-0000-C000-000000000046}",p 0,i 1,g "{000214F9-0000-0000-C000-000000000046}",*p.r2)i.r3'
  ${If} $3 == 0
    System::Call '$2->0(g "{0000010B-0000-0000-C000-000000000046}",*p.r1)i.r3'
    ${If} $3 == 0
      System::Call '$1->5(w r0,i 0)i.r3' ; IPersistFile::Load (somente leitura)
      ${If} $3 == 0
        System::Call '$2->3(w .r3,i ${NSIS_MAX_STRLEN},p 0,i 4)i.r0' ; IShellLinkW::GetPath, SLGP_RAWPATH
        ${If} $0 >= 0
          StrCpy $5 0
          ${If} $0 == 0
          ${AndIf} $3 == "$INSTDIR\Resenha.exe"
            StrCpy $5 1
          ${EndIf}
        ${EndIf}
      ${EndIf}
      System::Call '$1->2()'
    ${EndIf}
    System::Call '$2->2()'
  ${EndIf}
  ${If} $4 >= 0
    System::Call 'ole32::CoUninitialize()'
  ${EndIf}
  StrCpy $0 $5
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Exch $0
FunctionEnd
!macroend

!macro RemoveOwnedLink PREFIX LINK FAILED
  ${If} ${FileExists} "${LINK}"
    Push "${LINK}"
    Call ${PREFIX}OwnLink
    Pop $0
    ${If} $0 == 1
      ClearErrors
      Delete "${LINK}"
      IfErrors ${FAILED}
    ${EndIf}
  ${EndIf}
!macroend

!macro RestoreStagedLink LINK SAVED
  ${If} $${SAVED} != ""
    ClearErrors
    Rename "$${SAVED}" "${LINK}"
    ${If} ${Errors}
      ; Não sobrescreve um atalho que tenha surgido durante a operação.
      StrCpy $LinkRollbackFailed 1
    ${Else}
      StrCpy $${SAVED} ""
    ${EndIf}
  ${EndIf}
!macroend

; Move para um nome reservado na mesma pasta/volume. Até confirmar a operação,
; o conteúdo original continua disponível, inclusive se o outro atalho falhar.
!macro StageOwnedLink PREFIX LINK DIRECTORY SAVED FAILED
  System::Call 'kernel32::GetFileAttributesW(w "${LINK}")i.r0 ?e'
  Pop $1
  ${If} $0 == -1
    ${If} $1 != 2 ; ERROR_FILE_NOT_FOUND
    ${AndIf} $1 != 3 ; ERROR_PATH_NOT_FOUND
      Goto ${FAILED}
    ${EndIf}
  ${Else}
    Push "${LINK}"
    Call ${PREFIX}OwnLink
    Pop $0
    ${If} $0 == 2
      Goto ${FAILED}
    ${ElseIf} $0 == 1
      ClearErrors
      GetTempFileName $1 "${DIRECTORY}"
      IfErrors ${FAILED}
      ; MOVEFILE_REPLACE_EXISTING substitui apenas o temporário que reservamos.
      System::Call 'kernel32::MoveFileExW(w "${LINK}",w r1,i 1)i.r0'
      ${If} $0 == 0
        Delete "$1"
        Goto ${FAILED}
      ${EndIf}
      StrCpy $${SAVED} $1
    ${EndIf}
  ${EndIf}
!macroend

!macro DeleteStagedLink SAVED
  ${If} $${SAVED} != ""
    Delete "$${SAVED}"
  ${EndIf}
!macroend

!insertmacro LinkCheck ""
!insertmacro LinkCheck "un."

; O temporário é vizinho do atalho, inclusive quando o Desktop está em outro volume.
; Rename não substitui um arquivo criado por outro processo durante a instalação.
!macro InstallLink LINK DIRECTORY CREATED FAILED
  System::Call 'kernel32::GetFileAttributesW(w "${LINK}")i.r0'
  ${If} $0 != -1
    IntOp $0 $0 & 16
    ${If} $0 == 16
      Goto ${FAILED}
    ${EndIf}
  ${Else}
    ClearErrors
    GetTempFileName $1 "${DIRECTORY}"
    IfErrors ${FAILED}
    CreateShortCut "$1.lnk" "$INSTDIR\Resenha.exe" "${APP_ARGS}" "$INSTDIR\Resenha.exe" 0 SW_SHOWNORMAL "" "Abrir o Resenha"
    IfErrors link_failed_${CREATED}
    Rename "$1.lnk" "${LINK}"
    IfErrors link_failed_${CREATED}
    StrCpy $${CREATED} 1
    Delete "$1"
    IfErrors ${FAILED}
  ${EndIf}
  Goto link_done_${CREATED}
  link_failed_${CREATED}:
    Delete "$1.lnk"
    Delete "$1"
    Goto ${FAILED}
  link_done_${CREATED}:
!macroend

Function .onInit
  SetShellVarContext current
  SetRegView 32
  StrCpy $INSTDIR "${BIN_DIR}" ; não aceita que /D redirecione a instalação
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Esta versão do Resenha precisa do Windows de 64 bits." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  StrCpy $Checked ${BST_UNCHECKED}
  ${If} ${FileExists} "${DESKTOP_LINK}"
    Push "${DESKTOP_LINK}"
    Call OwnLink
    Pop $0
    ${If} $0 == 1
      StrCpy $Checked ${BST_CHECKED}
    ${EndIf}
  ${EndIf}
FunctionEnd

Function InstallPage
  !insertmacro MUI_HEADER_TEXT "Instalar o Resenha" "Disponível só para você. Não precisa de administrador."
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:&Instalar e abrir"
  !insertmacro WELCOME_FRAME "RESENHA  /  WINDOWS" "O Resenha no seu PC" "Se já usava o ZIP, suas salas e seu perfil continuam aqui. O atalho da área de trabalho é opcional."
  ${NSD_CreateCheckbox} 14u 107u 270u 15u "Criar também um atalho na área de trabalho"
  Pop $Choice
  System::Call 'uxtheme::SetWindowTheme(p $Choice, w " ", w " ")'
  SetCtlColors $Choice F6F4F2 232222
  ${NSD_SetState} $Choice $Checked
  nsDialogs::Show
  ${NSD_FreeIcon} $Pic
  System::Call 'gdi32::DeleteObject(p $HeadingFont)'
FunctionEnd

Function InstallChoice
  ${NSD_GetState} $Choice $Checked
FunctionEnd

Section "Resenha"
  SetDetailsPrint none
  System::Call 'advapi32::RegOpenKeyExW(p 0x80000001,w "${ARP}",i 0,i 0x20219,*p.r1)i.r0'
  ${If} $0 == 0
    System::Call 'advapi32::RegCloseKey(p r1)'
    ReadRegStr $0 HKCU "${ARP}" "InstallLocation"
    ${If} $0 != "$INSTDIR"
      Goto collision
    ${EndIf}
    StrCpy $Registered 1
  ${ElseIf} $0 != 2
    StrCpy $InstallError "Não foi possível acessar o registro do Resenha no Windows."
    Goto install_failed
  ${ElseIf} ${FileExists} "$INSTDIR"
  ${OrIf} ${FileExists} "${UNINSTALLER}"
    Goto collision
  ${EndIf}
  ; Prepara os arquivos antes de encostar na instalação antiga.
  ClearErrors
  CreateDirectory "$LOCALAPPDATA\Programs"
  IfErrors prepare_failed
  GetTempFileName $Stage "$LOCALAPPDATA\Programs"
  IfErrors prepare_failed
  Delete "$Stage"
  IfErrors prepare_failed
  SetOutPath "$Stage"
  File /r "${PAYLOAD}\*"
  IfErrors prepare_failed
  WriteUninstaller "$Stage\Resenha-Desinstalar.exe"
  IfErrors prepare_failed
  SetOutPath "$LOCALAPPDATA\Programs"
  ${If} ${FileExists} "$INSTDIR\."
    GetTempFileName $0 "$OUTDIR"
    IfErrors prepare_failed
    Delete "$0"
    IfErrors prepare_failed
    Rename "$INSTDIR" "$0"
    IfErrors busy_failed
    StrCpy $Previous $0
  ${EndIf}
  Rename "$Stage" "$INSTDIR"
  IfErrors prepare_failed
  StrCpy $Stage ""
  StrCpy $NewPayload 1
  ${If} ${FileExists} "${UNINSTALLER}"
    GetTempFileName $0 "$OUTDIR"
    IfErrors prepare_failed
    Delete "$0"
    IfErrors prepare_failed
    Rename "${UNINSTALLER}" "$0"
    IfErrors busy_failed
    StrCpy $OldUninstaller $0
  ${EndIf}
  Rename "$INSTDIR\Resenha-Desinstalar.exe" "${UNINSTALLER}"
  IfErrors prepare_failed
  StrCpy $NewUninstaller 1

  SetOutPath "$INSTDIR"
  ${IfNot} ${FileExists} "$SMPROGRAMS\Resenha\."
    ClearErrors
    CreateDirectory "$SMPROGRAMS\Resenha"
    IfErrors shortcut_failed
    StrCpy $NewStartDir 1
  ${EndIf}
  !insertmacro InstallLink "${START_LINK}" "$SMPROGRAMS\Resenha" NewStart shortcut_failed
  ${If} $NewStart != 1
    Push "${START_LINK}"
    Call OwnLink
    Pop $0
    ${If} $0 != 1
      StrCpy $StartOccupied 1
    ${EndIf}
  ${EndIf}
  ${If} $Checked == ${BST_CHECKED}
    !insertmacro InstallLink "${DESKTOP_LINK}" "$DESKTOP" NewDesktop shortcut_failed
  ${Else}
    !insertmacro StageOwnedLink "" "${DESKTOP_LINK}" "$DESKTOP" SavedDesktop shortcut_failed
  ${EndIf}

  ClearErrors
  ${If} $Registered != 1
    StrCpy $Registered new
    WriteRegStr HKCU "${ARP}" "DisplayName" "Resenha"
    WriteRegStr HKCU "${ARP}" "Publisher" "${PUBLISHER}"
    WriteRegStr HKCU "${ARP}" "DisplayIcon" '"$INSTDIR\Resenha.exe",0'
    WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${ARP}" "UninstallString" '"${UNINSTALLER}"'
    WriteRegStr HKCU "${ARP}" "QuietUninstallString" '"${UNINSTALLER}" /S'
    WriteRegDWORD HKCU "${ARP}" "NoModify" 1
    WriteRegDWORD HKCU "${ARP}" "NoRepair" 1
    IfErrors registry_failed
  ${EndIf}
  WriteRegStr HKCU "${ARP}" "DisplayVersion" "${VERSION}"
  IfErrors registry_failed
  !insertmacro DeleteStagedLink SavedDesktop
  ${If} $Previous != ""
    RMDir /r "$Previous"
  ${EndIf}
  ${If} $OldUninstaller != ""
    Delete "$OldUninstaller"
  ${EndIf}
  IfErrors cleanup_failed
  Goto install_done

  collision:
    StrCpy $InstallError "Já existem arquivos ou um registro do Resenha nesse local. Nada foi alterado."
    Goto install_failed
  prepare_failed:
    StrCpy $InstallError "Não deu para instalar. Verifique o espaço disponível e tente novamente."
    Goto install_failed
  busy_failed:
    StrCpy $InstallError "Feche o Resenha pelo ícone perto do relógio (Sair) e tente novamente."
    Goto install_failed
  shortcut_failed:
    StrCpy $InstallError "Não deu para aplicar a escolha de atalhos. Feche qualquer atalho do Resenha em uso e tente novamente."
    Goto install_failed
  registry_failed:
    StrCpy $InstallError "Não deu para registrar o Resenha em Aplicativos instalados. Confira as permissões e tente novamente."
  install_failed:
    SetOutPath "$LOCALAPPDATA\Programs"
    !insertmacro RestoreStagedLink "${DESKTOP_LINK}" SavedDesktop
    ClearErrors
    ${If} $Registered == "new"
      DeleteRegKey HKCU "${ARP}"
    ${EndIf}
    ${If} $NewDesktop == 1
      !insertmacro RemoveOwnedLink "" "${DESKTOP_LINK}" rollback_failed
    ${EndIf}
    ${If} $NewStart == 1
      !insertmacro RemoveOwnedLink "" "${START_LINK}" rollback_failed
    ${EndIf}
    ${If} $NewStartDir == 1
      RMDir "$SMPROGRAMS\Resenha"
    ${EndIf}
    ${If} $NewUninstaller == 1
      Delete "${UNINSTALLER}"
    ${EndIf}
    ${If} $OldUninstaller != ""
      Rename "$OldUninstaller" "${UNINSTALLER}"
    ${EndIf}
    ${If} $NewPayload == 1
      RMDir /r "$INSTDIR"
    ${EndIf}
    ${If} $Previous != ""
      Rename "$Previous" "$INSTDIR"
    ${EndIf}
    ${If} $Stage != ""
      RMDir /r "$Stage"
    ${EndIf}
    IfErrors rollback_failed
    ${If} $LinkRollbackFailed == 1
      Goto rollback_failed
    ${EndIf}
    Goto show_error
  cleanup_failed:
    StrCpy $InstallError "O Resenha foi instalado, mas sobraram arquivos da instalação anterior ou do atalho.$\n$Previous$\n$OldUninstaller$\n$SavedDesktop"
    Goto show_error
  rollback_failed:
    StrCpy $InstallError "$InstallError$\nA restauração ficou incompleta. Confira a pasta $LOCALAPPDATA\Programs e os atalhos.$\n$SavedDesktop"
  show_error:
    MessageBox MB_OK|MB_ICONSTOP "$InstallError" /SD IDOK
    SetErrorLevel 2
    Quit
  install_done:
SectionEnd

Function .onInstSuccess
  IfSilent done
  ${If} $StartOccupied == 1
    MessageBox MB_OK|MB_ICONINFORMATION "O Resenha foi instalado, mas não criamos um atalho no menu Iniciar porque já existe outro atalho com esse nome. O atalho existente não foi alterado."
  ${EndIf}
  SetOutPath "$INSTDIR"
  Exec '"$INSTDIR\Resenha.exe" ${APP_ARGS}'
  done:
FunctionEnd

Function un.onInit
  SetShellVarContext current
  SetRegView 32
  StrCpy $INSTDIR "${BIN_DIR}"
  StrCpy $Checked ${BST_UNCHECKED}
  ReadRegStr $0 HKCU "${ARP}" "InstallLocation"
  ${If} $0 != "$INSTDIR"
    SetErrorLevel 2
    Quit
  ${EndIf}
FunctionEnd

Function un.RemovePage
  !insertmacro MUI_HEADER_TEXT "Desinstalar o Resenha" "Você escolhe o que fazer com seus dados."
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:&Desinstalar"
  !insertmacro WELCOME_FRAME "RESENHA  /  WINDOWS" "Vai sair do seu PC?" "Por padrão, suas salas e seu perfil ficam no PC, prontos para a próxima instalação."
  ${NSD_CreateCheckbox} 14u 103u 270u 15u "Apagar também minhas salas, meu perfil e minhas preferências"
  Pop $Choice
  System::Call 'uxtheme::SetWindowTheme(p $Choice, w " ", w " ")'
  SetCtlColors $Choice F6F4F2 232222
  ${NSD_SetState} $Choice $Checked
  !insertmacro TEXT 26u 122u 260u 24u "Isso também apaga os dados que a versão portátil (ZIP) usa neste PC. Não dá para desfazer."
  Pop $0
  SetCtlColors $0 F4AE7B 232222
  nsDialogs::Show
  ${NSD_FreeIcon} $Pic
  System::Call 'gdi32::DeleteObject(p $HeadingFont)'
FunctionEnd

Function un.RemoveChoice
  ${NSD_GetState} $Choice $Checked
FunctionEnd

Section "Uninstall"
  SetDetailsPrint none
  SetAutoClose false
  SetOutPath "$LOCALAPPDATA\Programs"
  ${If} $Checked == ${BST_CHECKED}
    Call un.RemoveData
    ${If} $InstallError != ""
      Goto data_failed
    ${EndIf}
  ${EndIf}
  !insertmacro StageOwnedLink "un." "${DESKTOP_LINK}" "$DESKTOP" SavedDesktop remove_link_failed
  !insertmacro StageOwnedLink "un." "${START_LINK}" "$SMPROGRAMS\Resenha" SavedStart remove_link_failed
  ${If} ${FileExists} "$INSTDIR\."
    ClearErrors
    GetTempFileName $Previous "$OUTDIR"
    IfErrors remove_busy
    Delete "$Previous"
    IfErrors remove_busy
    Rename "$INSTDIR" "$Previous"
    IfErrors remove_busy
    RMDir /r "$Previous"
    IfErrors remove_payload_failed
  ${EndIf}
  ClearErrors
  Delete "${UNINSTALLER}"
  IfErrors remove_exe_failed
  DeleteRegKey HKCU "${ARP}"
  IfErrors remove_registry_failed
  !insertmacro DeleteStagedLink SavedStart
  !insertmacro DeleteStagedLink SavedDesktop
  IfErrors remove_backup_failed
  ; Só remove a pasta do menu quando vazia; não toca em outros atalhos.
  RMDir "$SMPROGRAMS\Resenha"
  StrCpy $InstallError "Desinstalação concluída."
  Goto remove_done
  data_failed:
    !insertmacro MUI_HEADER_TEXT "Não deu para apagar todos os dados" "Feche o Resenha e os arquivos em uso antes de tentar novamente."
    ${If} $ReportPath != ""
      MessageBox MB_OK|MB_ICONEXCLAMATION "Alguns dados não foram apagados. O Resenha continua instalado. Feche os arquivos em uso e tente de novo.$\n$\nVeja o que sobrou neste arquivo:$\n$ReportPath" /SD IDOK
    ${Else}
      MessageBox MB_OK|MB_ICONEXCLAMATION "Alguns dados não foram apagados. O Resenha continua instalado. Não foi possível gravar a lista. Confira estas pastas, feche os arquivos em uso e tente de novo:$\n$DataLocal$\n$DataHome" /SD IDOK
    ${EndIf}
    SetErrorLevel 2
    Goto remove_done
  remove_busy:
    StrCpy $InstallError "Feche o Resenha pelo ícone perto do relógio (Sair) e tente novamente."
    Goto remove_failed
  remove_link_failed:
    StrCpy $InstallError "Não deu para apagar um atalho do Resenha. O aplicativo continua instalado. Feche o arquivo em uso e tente novamente."
    Goto remove_failed
  remove_payload_failed:
    StrCpy $InstallError "Alguns arquivos do aplicativo ficaram em $Previous. Remova o bloqueio, apague essa pasta e tente novamente."
    Goto remove_failed
  remove_exe_failed:
    StrCpy $InstallError "O aplicativo foi removido, mas o desinstalador está em uso. Feche o arquivo e tente novamente."
    Goto remove_failed
  remove_registry_failed:
    StrCpy $InstallError "O aplicativo foi removido, mas não deu para retirar a entrada de Aplicativos instalados. Confira as permissões do Windows."
  remove_failed:
    !insertmacro RestoreStagedLink "${START_LINK}" SavedStart
    !insertmacro RestoreStagedLink "${DESKTOP_LINK}" SavedDesktop
    ${If} $LinkRollbackFailed == 1
      StrCpy $InstallError "$InstallError$\nNão deu para restaurar todos os atalhos. As cópias que sobraram estão em:$\n$SavedStart$\n$SavedDesktop"
    ${EndIf}
    Goto show_remove_error
  remove_backup_failed:
    StrCpy $InstallError "O Resenha e seus atalhos foram removidos, mas sobraram cópias temporárias de atalhos:$\n$SavedStart$\n$SavedDesktop"
  show_remove_error:
    MessageBox MB_OK|MB_ICONSTOP "$InstallError" /SD IDOK
    SetErrorLevel 2
    Quit
  remove_done:
    Call un.RemoveStatus
SectionEnd
