; A janela e o motor compartilham somente uma pasta privada criada pelo NSIS.
Var Interactive
Var UiProcess
Var UiFile

!macro SetupWindow PREFIX MODE
Function ${PREFIX}Ask
  IfSilent done
  InitPluginsDir
  ClearErrors
  File /oname=$PLUGINSDIR\Resenha-SetupUI.exe "${SETUP_UI}"
  File /oname=$PLUGINSDIR\Figtree.ttf "${FONT}"
  File /oname=$PLUGINSDIR\Pipoquinha.png "${LOGO}"
  IfErrors unavailable

  ; STARTUPINFOW e PROCESS_INFORMATION no ABI de 32 bits do NSIS.
  System::Call '*(i 68,p 0,p 0,p 0,i 0,i 0,i 0,i 0,i 0,i 0,i 0,i 0,&i2 0,&i2 0,p 0,p 0,p 0,p 0)p.r0'
  System::Alloc 16
  Pop $1
  System::Call 'kernel32::GetCurrentProcessId()i.r4'
  System::Call 'kernel32::CreateProcessW(w "$PLUGINSDIR\Resenha-SetupUI.exe",w `"$PLUGINSDIR\Resenha-SetupUI.exe" $4 ${MODE} $Checked "$INSTDIR"`,p 0,p 0,i 0,i 0,p 0,w "$PLUGINSDIR",p r0,p r1)i.r4'
  ${If} $4 != 0
    System::Call '*$1(p.r2,p.r3,i,i)'
    StrCpy $UiProcess $2
    System::Call 'kernel32::CloseHandle(p r3)'
  ${EndIf}
  System::Free $0
  System::Free $1
  ${If} $4 == 0
    Goto unavailable
  ${EndIf}
  await_choice:
    ClearErrors
    FileOpen $UiFile "$PLUGINSDIR\choice.txt" r
    ${IfNot} ${Errors}
      FileRead $UiFile $0
      FileClose $UiFile
      ${If} $0 == 0
      ${OrIf} $0 == 1
        StrCpy $Checked $0
        StrCpy $Interactive 1
        SetSilent silent ; a janela WPF é a única visível, mesmo durante a seção
        ClearErrors
        Return
      ${EndIf}
      Goto unavailable
    ${EndIf}
    System::Call 'kernel32::WaitForSingleObject(p $UiProcess,i 50)i.r0'
    ${If} $0 == 258 ; WAIT_TIMEOUT
      Goto await_choice
    ${EndIf}
    System::Call 'kernel32::GetExitCodeProcess(p $UiProcess,*i.r0)'
    System::Call 'kernel32::CloseHandle(p $UiProcess)'
    ${If} $0 == 0
      SetErrorLevel 1 ; fechou antes de confirmar: nada muda
      Quit
    ${EndIf}
  unavailable:
    MessageBox MB_OK|MB_ICONSTOP "Não deu para abrir a janela do Resenha. Verifique o .NET Framework do Windows e tente novamente." /SD IDOK
    SetErrorLevel 2
    Quit
  done:
FunctionEnd

Function ${PREFIX}Result
  ; Resultado no topo da pilha (tipo, seguido da mensagem).
  Exch $0
  ${If} $Interactive == 1
    ClearErrors
    FileOpen $UiFile "$PLUGINSDIR\result.tmp" w
    ${IfNot} ${Errors}
      FileWriteUTF16LE /BOM $UiFile "$0"
      FileClose $UiFile
      Rename "$PLUGINSDIR\result.tmp" "$PLUGINSDIR\result.txt"
    ${EndIf}
    ${If} ${Errors}
      ; Não espere uma janela ocupada para sempre se não for possível avisá-la.
      System::Call 'kernel32::TerminateProcess(p $UiProcess,i 2)'
    ${EndIf}
    System::Call 'kernel32::WaitForSingleObject(p $UiProcess,i -1)'
    System::Call 'kernel32::CloseHandle(p $UiProcess)'
    StrCpy $Interactive 0
  ${EndIf}
  Pop $0
FunctionEnd
!macroend

!macro Progress VALUE
  ${If} $Interactive == 1
    ClearErrors
    FileOpen $UiFile "$PLUGINSDIR\progress.txt" w
    ${IfNot} ${Errors}
      FileWrite $UiFile "${VALUE}"
      FileClose $UiFile
    ${EndIf}
    ClearErrors ; a indicação visual não muda o resultado da transação
  ${EndIf}
!macroend

!macro Extracted VALUE
  IfErrors prepare_failed
  !insertmacro Progress ${VALUE}
!macroend
