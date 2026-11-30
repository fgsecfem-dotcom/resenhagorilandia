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
  ; Assina só os dois executáveis do NSIS, sem tocar no payload EVS.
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
Var DesktopOwned
Var Dialog
Var Pic
Var HeadingFont
Var Stage
Var Previous
Var InstallError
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

Function .onInit
  SetShellVarContext current
  SetRegView 32
  StrCpy $INSTDIR "${BIN_DIR}" ; não aceita que /D redirecione a instalação
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Esta versão do Resenha precisa do Windows de 64 bits." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  ReadRegDWORD $DesktopOwned HKCU "${ARP}" "DesktopShortcut"
  StrCpy $Checked ${BST_UNCHECKED}
  ${If} $DesktopOwned == 1
    ${AndIf} ${FileExists} "${DESKTOP_LINK}"
    StrCpy $Checked ${BST_CHECKED}
  ${EndIf}
FunctionEnd

Function InstallPage
  !insertmacro MUI_HEADER_TEXT "Instalar o Resenha" "Disponível só para você. Não precisa de administrador."
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:&Instalar e abrir"
  !insertmacro WELCOME_FRAME "RESENHA  /  WINDOWS" "O Resenha no seu PC" "Você encontra o Resenha no menu Iniciar. Se já usava o ZIP, suas salas e seu perfil continuam aqui."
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
  ${If} ${FileExists} "$INSTDIR\."
    ReadRegStr $0 HKCU "${ARP}" "InstallLocation"
    ${If} $0 != "$INSTDIR"
      StrCpy $InstallError "Já existe uma pasta do Resenha nesse local. Mova a pasta antiga para outro lugar e tente novamente."
      Goto install_failed
    ${EndIf}
  ${EndIf}
  ; Prepara os arquivos antes de encostar na instalação antiga.
  ClearErrors
  CreateDirectory "$LOCALAPPDATA\Programs"
  GetTempFileName $Stage "$LOCALAPPDATA\Programs"
  IfErrors prepare_failed
  Delete "$Stage"
  SetOutPath "$Stage"
  File /r "${PAYLOAD}\*"
  IfErrors prepare_failed
  WriteUninstaller "$Stage\Resenha-Desinstalar.exe"
  IfErrors prepare_failed
  SetOutPath "$LOCALAPPDATA\Programs"
  ${If} ${FileExists} "$INSTDIR\."
    GetTempFileName $Previous "$OUTDIR"
    IfErrors prepare_failed
    Delete "$Previous"
    Rename "$INSTDIR" "$Previous"
    IfErrors busy_failed
  ${EndIf}
  Rename "$Stage" "$INSTDIR"
  IfErrors prepare_failed
  ClearErrors
  Rename "$INSTDIR\Resenha-Desinstalar.exe" "${UNINSTALLER}"
  ${If} ${Errors}
    ; Rename não sobrescreve o executável na reinstalação. Mantém o anterior
    ; até o novo estar inteiro no disco; o antigo continua válido se estiver em uso.
    ClearErrors
    Delete "${UNINSTALLER}"
    Rename "$INSTDIR\Resenha-Desinstalar.exe" "${UNINSTALLER}"
    IfErrors move_back
  ${EndIf}

  WriteRegStr HKCU "${ARP}" "DisplayName" "Resenha"
  WriteRegStr HKCU "${ARP}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${ARP}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${ARP}" "DisplayIcon" '"$INSTDIR\Resenha.exe",0'
  WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${ARP}" "UninstallString" '"${UNINSTALLER}"'
  WriteRegStr HKCU "${ARP}" "QuietUninstallString" '"${UNINSTALLER}" /S'
  WriteRegDWORD HKCU "${ARP}" "NoModify" 1
  WriteRegDWORD HKCU "${ARP}" "NoRepair" 1

  SetOutPath "$INSTDIR"
  CreateDirectory "$SMPROGRAMS\Resenha"
  CreateShortCut "${START_LINK}" "$INSTDIR\Resenha.exe" "${APP_ARGS}" "$INSTDIR\Resenha.exe" 0 SW_SHOWNORMAL "" "Abrir o Resenha"
  ${If} $Checked == ${BST_CHECKED}
    ; Não substitui um atalho portátil que não foi criado pelo instalador.
    ${If} $DesktopOwned == 1
    ${OrIfNot} ${FileExists} "${DESKTOP_LINK}"
      ClearErrors
      CreateShortCut "${DESKTOP_LINK}" "$INSTDIR\Resenha.exe" "${APP_ARGS}" "$INSTDIR\Resenha.exe" 0 SW_SHOWNORMAL "" "Abrir o Resenha"
      ${IfNot} ${Errors}
        StrCpy $DesktopOwned 1
      ${EndIf}
    ${EndIf}
  ${ElseIf} $DesktopOwned == 1
    Delete "${DESKTOP_LINK}"
    StrCpy $DesktopOwned 0
  ${EndIf}
  WriteRegDWORD HKCU "${ARP}" "DesktopShortcut" $DesktopOwned
  ${If} $Previous != ""
    RMDir /r "$Previous"
  ${EndIf}
  Goto install_done

  move_back:
    SetOutPath "$LOCALAPPDATA\Programs"
    Rename "$INSTDIR" "$Stage"
  prepare_failed:
    StrCpy $InstallError "Não deu para instalar. Verifique o espaço disponível e tente novamente."
    Goto install_failed
  busy_failed:
    StrCpy $InstallError "Feche o Resenha pelo ícone perto do relógio (Sair) e tente novamente."
  install_failed:
    SetOutPath "$LOCALAPPDATA\Programs"
    ${If} $Previous != ""
    ${AndIf} ${FileExists} "$Previous\Resenha.exe"
      Rename "$Previous" "$INSTDIR"
    ${EndIf}
    ${If} $Stage != ""
      RMDir /r "$Stage"
    ${EndIf}
    MessageBox MB_OK|MB_ICONSTOP "$InstallError" /SD IDOK
    SetErrorLevel 2
    Quit
  install_done:
SectionEnd

Function .onInstSuccess
  IfSilent done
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
  ${If} ${FileExists} "$INSTDIR\."
    ClearErrors
    GetTempFileName $Previous "$OUTDIR"
    IfErrors remove_busy
    Delete "$Previous"
    Rename "$INSTDIR" "$Previous"
    IfErrors remove_busy
    RMDir /r "$Previous"
  ${EndIf}
  ReadRegDWORD $DesktopOwned HKCU "${ARP}" "DesktopShortcut"
  ${If} $DesktopOwned == 1
    Delete "${DESKTOP_LINK}"
  ${EndIf}
  Delete "${START_LINK}"
  RMDir "$SMPROGRAMS\Resenha"
  Delete "${UNINSTALLER}"
  DeleteRegKey HKCU "${ARP}"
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
    MessageBox MB_OK|MB_ICONSTOP "Feche o Resenha pelo ícone perto do relógio (Sair) e tente novamente." /SD IDOK
    SetErrorLevel 2
    Quit
  remove_done:
    Call un.RemoveStatus
SectionEnd
