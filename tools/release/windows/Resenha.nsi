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
  ; Assina só os executáveis finais do NSIS; não altera a árvore do Electron.
  !uninstfinalize '"${SIGNTOOL}" sign /a /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 "%1"' = 0
  !finalize '"${SIGNTOOL}" sign /a /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 "%1"' = 0
!endif

!include "LogicLib.nsh"
!include "x64.nsh"
!define BST_UNCHECKED 0
!define BST_CHECKED 1
!include "SetupWindow.nsh"
LoadLanguageFile "${NSISDIR}\Contrib\Language files\PortugueseBR.nlf"
Icon "${ICON}"
UninstallIcon "${ICON}"

!ifdef QA_ISOLATE
  !define INSTALL_NAME "Resenha-${QA_PROFILE}"
!else
  !define INSTALL_NAME "Resenha"
!endif
!ifndef QA_ISOLATE
  !define NOTIF_CLEAN
!else ifdef QA_REAL_KEYS
  !define NOTIF_CLEAN
!endif
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\${INSTALL_NAME}"
!define BIN_DIR "$LOCALAPPDATA\Programs\${INSTALL_NAME}"
!define UNINSTALLER "$LOCALAPPDATA\Programs\${INSTALL_NAME}-Desinstalar.exe"
!define START_DIR "$SMPROGRAMS\${INSTALL_NAME}"
!define START_LINK "${START_DIR}\Resenha.lnk"
!define DESKTOP_LINK "$DESKTOP\${INSTALL_NAME}.lnk"
!ifdef QA_PROFILE
  !define PROFILE_SUFFIX "-${QA_PROFILE}"
  !ifdef QA_REAL_KEYS
    ; QA da chave real: o app grava HKCU\Software\Classes\resenha; o roteiro faz backup e restauração.
    !define PROTOCOL "Software\Classes\resenha"
  !else
    !define PROTOCOL "Software\Classes\resenha-${QA_PROFILE}"
  !endif
  !define APP_ARGS "--profile=${QA_PROFILE} --remote-debugging-port=${QA_PORT}"
!else
  !define PROFILE_SUFFIX ""
  !define PROTOCOL "Software\Classes\resenha"
  !define APP_ARGS ""
!endif

Var Checked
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

; Páginas internas do NSIS; ambos os fluxos entram em modo silencioso antes de exibi-las.
Page instfiles
UninstPage instfiles
!insertmacro SetupWindow "" install
!insertmacro SetupWindow "un." uninstall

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
  Call Ask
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
  !include "${PAYLOAD_NSH}"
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
  !insertmacro Progress 95

  SetOutPath "$INSTDIR"
  ${IfNot} ${FileExists} "${START_DIR}\."
    ClearErrors
    CreateDirectory "${START_DIR}"
    IfErrors shortcut_failed
    StrCpy $NewStartDir 1
  ${EndIf}
  !insertmacro InstallLink "${START_LINK}" "${START_DIR}" NewStart shortcut_failed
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
      RMDir "${START_DIR}"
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
    Push "E$\n$InstallError"
    Call Result
    SetErrorLevel 2
    Quit
  install_done:
SectionEnd

Function .onInstSuccess
  ${If} $Interactive != 1
    Return
  ${EndIf}
  ${If} $StartOccupied == 1
    Push "W$\nNão criamos o atalho do menu Iniciar porque esse nome já estava em uso. O outro atalho não foi alterado."
  ${Else}
    Push "I"
  ${EndIf}
  Call Result
  SetOutPath "$INSTDIR"
  Exec '"$INSTDIR\Resenha.exe" ${APP_ARGS}'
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
  Call un.Ask
FunctionEnd

Section "Uninstall"
  SetDetailsPrint none
  SetOutPath "$LOCALAPPDATA\Programs"
  ${If} $Checked == ${BST_CHECKED}
    Call un.RemoveData
    ${If} $InstallError != ""
      Goto data_failed
    ${EndIf}
  ${EndIf}
  !insertmacro Progress 20
  !insertmacro StageOwnedLink "un." "${DESKTOP_LINK}" "$DESKTOP" SavedDesktop remove_link_failed
  !insertmacro StageOwnedLink "un." "${START_LINK}" "${START_DIR}" SavedStart remove_link_failed
  !insertmacro Progress 35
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
  !insertmacro Progress 85
  System::Call 'advapi32::RegOpenKeyExW(p 0x80000001,w "${PROTOCOL}",i 0,i 0x20019,*p.r1)i.r0'
  ${If} $0 == 0
    System::Call 'advapi32::RegCloseKey(p r1)'
    ClearErrors
    DeleteRegKey HKCU "${PROTOCOL}"
    IfErrors remove_protocol_failed
  ${ElseIf} $0 != 2
    Goto remove_protocol_failed
  ${EndIf}
  ClearErrors
  Delete "${UNINSTALLER}"
  IfErrors remove_exe_failed
  DeleteRegKey HKCU "${ARP}"
  IfErrors remove_registry_failed
  !ifdef NOTIF_CLEAN
    ; Preferência de avisos do Windows do app: id atual e o da 2.5 (com.lucas.resenha). Só limpeza, sem checar erro.
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\br.com.resenha.app"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\com.lucas.resenha"
    ClearErrors
  !endif
  !insertmacro DeleteStagedLink SavedStart
  !insertmacro DeleteStagedLink SavedDesktop
  IfErrors remove_backup_failed
  ; Só remove a pasta do menu quando vazia; não toca em outros atalhos.
  RMDir "${START_DIR}"
  ${If} $Checked == ${BST_CHECKED}
    Push "D$\nO aplicativo, os atalhos e os dados foram removidos deste PC."
  ${Else}
    Push "D$\nO aplicativo e os atalhos foram removidos. Suas salas e seu perfil continuam neste PC."
  ${EndIf}
  Call un.Result
  Goto remove_done
  data_failed:
    ${If} $ReportPath != ""
      StrCpy $InstallError "Alguns dados não foram apagados. O Resenha continua instalado. Feche os arquivos em uso e tente de novo.$\n$\nVeja o que sobrou neste arquivo:$\n$ReportPath"
    ${Else}
      StrCpy $InstallError "Alguns dados não foram apagados. O Resenha continua instalado. Não foi possível gravar a lista. Confira estas pastas, feche os arquivos em uso e tente de novo:$\n$DataLocal$\n$DataHome"
    ${EndIf}
    Goto show_remove_error
  remove_busy:
    StrCpy $InstallError "Feche o Resenha pelo ícone perto do relógio (Sair) e tente novamente."
    Goto remove_failed
  remove_link_failed:
    StrCpy $InstallError "Não deu para apagar um atalho do Resenha. O aplicativo continua instalado. Feche o arquivo em uso e tente novamente."
    Goto remove_failed
  remove_payload_failed:
    StrCpy $InstallError "Alguns arquivos do aplicativo ficaram em $Previous. Remova o bloqueio, apague essa pasta e tente novamente."
    Goto remove_failed
  remove_protocol_failed:
    StrCpy $InstallError "O aplicativo foi removido, mas não deu para retirar o link resenha:// do Windows. Confira as permissões e tente novamente."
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
    Push "E$\n$InstallError"
    Call un.Result
    SetErrorLevel 2
    Quit
  remove_done:
SectionEnd
