; The engine runs beside danil-desktop.exe and outlives the window. Before removing it,
; the uninstaller asks it for `service stop`, which it refuses with live turns;
; then the uninstaller stops instead of cutting them. Only a silent engine is killed.
; NSIS is 32-bit: its PowerShell cannot read Process.Path of the 64-bit engine, WMI can.
; The engine ships as danil-engine.exe. Macros also handle the legacy engine binary
; left by installations <= 0.3.6. `scripts/guards/engine-names.mjs` checks them against ENGINE_NAMES in engine.rs.
!define DANIL_LEGACY_WINDOW "terminus.exe"
!define DANIL_LEGACY_ENGINE "seldon-runtime.exe"

!macro DANIL_KILL_ENGINE
  nsExec::Exec `powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | Where-Object { ($$_.Name -eq 'danil-engine.exe' -or $$_.Name -eq 'seldon-runtime.exe') -and $$_.ExecutablePath -like '$INSTDIR\*' } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force }"`
  Pop $0
!macroend

; `danil-desktop.exe --stop-engine` exits 0 when it stopped, 3 when the engine is working, 1 when it did not answer.
!macro DANIL_STOP_ENGINE STOPPER
  nsExec::Exec `"${STOPPER}" --stop-engine`
  Pop $0
  ${If} $0 == 3
    MessageBox MB_OK|MB_ICONEXCLAMATION "Danil is still working on a task. Let it finish, or stop it, and run this again.$\r$\n$\r$\nDanil sigue trabajando en una tarea. Deja que termine, o detenla, y vuelve a ejecutar esto." /SD IDOK
    Abort
  ${ElseIf} $0 != 0
    !insertmacro DANIL_KILL_ENGINE
  ${EndIf}
!macroend

!macro DANIL_SWEEP
  Delete "$INSTDIR\old_*danil-engine.exe"
  Delete "$INSTDIR\old_*seldon-runtime.exe"
  ${IfNot} ${FileExists} "$INSTDIR\old_*danil-engine.exe"
  ${AndIfNot} ${FileExists} "$INSTDIR\old_*seldon-runtime.exe"
    Delete "$INSTDIR\old_*.exe"
  ${EndIf}
!macroend

; Windows renames a running .exe but does not overwrite it: what is open keeps
; running from old_*, and the app removes those files when it starts again.
; Window and engine share one prefix: a set-aside engine still working is reopened
; with its own window, so that window stays while any set-aside engine is left.
!macro DANIL_SET_ASIDE WINDOW
  !insertmacro DANIL_SWEEP
  StrCpy $R8 "$INSTDIR\old_"
  ${If} ${FileExists} "$INSTDIR\old_${WINDOW}"
  ${OrIf} ${FileExists} "$INSTDIR\old_${DANIL_LEGACY_WINDOW}"
  ${OrIf} ${FileExists} "$INSTDIR\old_danil-engine.exe"
  ${OrIf} ${FileExists} "$INSTDIR\old_seldon-runtime.exe"
  ${OrIf} ${FileExists} "$INSTDIR\old_danil.exe"
  ${OrIf} ${FileExists} "$INSTDIR\old_kn.exe"
    System::Call 'kernel32::GetTickCount()i.R9'
    StrCpy $R8 "$INSTDIR\old_$R9_"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\${WINDOW}"
    Rename "$INSTDIR\${WINDOW}" "$R8${WINDOW}"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\${DANIL_LEGACY_WINDOW}"
    Rename "$INSTDIR\${DANIL_LEGACY_WINDOW}" "$R8${DANIL_LEGACY_WINDOW}"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\danil-engine.exe"
    Rename "$INSTDIR\danil-engine.exe" "$R8danil-engine.exe"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\seldon-runtime.exe"
    Rename "$INSTDIR\seldon-runtime.exe" "$R8seldon-runtime.exe"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\danil.exe"
    Rename "$INSTDIR\danil.exe" "$R8danil.exe"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\kn.exe"
    Rename "$INSTDIR\kn.exe" "$R8kn.exe"
  ${EndIf}
!macroend

; The template kills the app before installing. Installing sets the files aside
; instead; only a real uninstall closes it. An installer replacing this copy
; runs the uninstaller in place (`_?=$INSTDIR`); Settings runs a temporary copy.
; Since CLI 2.12 the template passes the full path; set-aside and process lookup need the file name.
!macro DANIL_KILL_IF_RUNNING EXE PRODUCT
  nsis_tauri_utils::FindProcessCurrentUser "${EXE}"
  Pop $R0
  ${If} $R0 = 0
    nsis_tauri_utils::StrReplace "$(appRunningOkKill)" "{{product_name}}" "${PRODUCT}"
    Pop $R2
    MessageBox MB_OKCANCEL $R2 /SD IDOK IDOK +2
    Abort
    nsis_tauri_utils::KillProcessCurrentUser "${EXE}"
    Pop $R0
    Sleep 500
  ${EndIf}
!macroend

!macroundef CheckIfAppIsRunning
!macro CheckIfAppIsRunning executablePath productName
  !ifdef __UNINSTALL__
    ${If} $EXEDIR == $INSTDIR
      !insertmacro DANIL_SET_ASIDE "${MAINBINARYNAME}.exe"
    ${Else}
      !insertmacro DANIL_KILL_IF_RUNNING "${MAINBINARYNAME}.exe" "${productName}"
      !insertmacro DANIL_KILL_IF_RUNNING "${DANIL_LEGACY_WINDOW}" "${productName}"
      ; The window restarts the engine that PREUNINSTALL stopped; that one has no turns yet.
      !insertmacro DANIL_KILL_ENGINE
    ${EndIf}
  !endif
!macroend

; Hasta la 0.2.x la app se instalaba como la marca previa (`…\Uninstall\<anterior>`,
; `Software\<fabricante>\<anterior>` y `%LOCALAPPDATA%\<anterior>`), y entre 0.3.0 y 0.3.7
; las actualizaciones desde 0.2.x se quedaron dentro de esa carpeta heredada. Ahora, al
; detectar esa carpeta heredada (ya sea bajo la clave anterior o bajo Danil), se instala en
; `%LOCALAPPDATA%\Danil` sin tocar la carpeta vieja hasta confirmar el post-install (rollback
; seguro si falla), se actualizan accesos directos y registro, y se retira la carpeta vieja
; (o se deja relevo firmado si 0.3.7 sigue abierto en `/S /UPDATE`).
; `scripts/guards/product-name.mjs` falla si se pierde mientras productName no sea este.
!define DANIL_LEGACY_PRODUCTNAME "Terminus"
Var DANIL_OLD_INSTALL_DIR

; La carpeta se decide en .onInit, antes de la página de carpeta y de que
; `Section Install` haga SetOutPath: el template llama a SetContext justo antes de
; poner la carpeta por omisión, y solo la pone si $INSTDIR sigue en el marcador.
; MANUKEY y PLACEHOLDER_INSTALL_DIR se definen después de incluir este archivo;
; se expanden al insertar la macro.
!macroundef SetContext
!macro SetContext
  !if "${INSTALLMODE}" == "currentUser"
    SetShellVarContext current
  !else if "${INSTALLMODE}" == "perMachine"
    SetShellVarContext all
  !endif

  ${If} ${RunningX64}
    !if "${ARCH}" == "x64"
      SetRegView 64
    !else if "${ARCH}" == "arm64"
      SetRegView 64
    !else
      SetRegView 32
    !endif
  ${EndIf}

  !ifndef __UNINSTALL__
    !insertmacro DANIL_ADOPT_LEGACY
  !endif
!macroend

; Sin `/D=` (el marcador sigue): si la clave Danil o la clave heredada apunta a una
; carpeta terminada en `\${DANIL_LEGACY_PRODUCTNAME}` que aún contiene la app, la
; anotamos en `$DANIL_OLD_INSTALL_DIR` y redirigimos `$INSTDIR` a la carpeta limpia
; de `${PRODUCTNAME}` sin tocar la vieja hasta confirmar el post-install.
!macro DANIL_ADOPT_LEGACY
  StrCpy $DANIL_OLD_INSTALL_DIR ""
  ${If} $INSTDIR == "${PLACEHOLDER_INSTALL_DIR}"
    ReadRegStr $R7 SHCTX "${MANUPRODUCTKEY}" ""
    ${If} $R7 == ""
      ReadRegStr $R7 SHCTX "${MANUKEY}\${DANIL_LEGACY_PRODUCTNAME}" ""
    ${EndIf}
    ${If} $R7 != ""
      StrCpy $R5 $R7 1 -1
      ${If} $R5 == "\"
        StrCpy $R7 $R7 -1
      ${EndIf}
      StrCpy $R6 $R7 "" -9
      ${If} $R6 == "\${DANIL_LEGACY_PRODUCTNAME}"
        ${If} ${FileExists} "$R7\${MAINBINARYNAME}.exe"
        ${OrIf} ${FileExists} "$R7\${DANIL_LEGACY_WINDOW}"
          StrCpy $DANIL_OLD_INSTALL_DIR $R7
          !if "${INSTALLMODE}" == "perMachine"
            !if "${ARCH}" == "x64"
              StrCpy $INSTDIR "$PROGRAMFILES64\${PRODUCTNAME}"
            !else if "${ARCH}" == "arm64"
              StrCpy $INSTDIR "$PROGRAMFILES64\${PRODUCTNAME}"
            !else
              StrCpy $INSTDIR "$PROGRAMFILES\${PRODUCTNAME}"
            !endif
          !else
            StrCpy $INSTDIR "$LOCALAPPDATA\${PRODUCTNAME}"
          !endif
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

; Un acceso viejo que apunta a esta instalación (o a la carpeta heredada que acabamos
; de migrar) pasa a llamarse Danil y apunta a `$INSTDIR\${MAINBINARYNAME}.exe`.
!macro DANIL_RENAME_LEGACY_SHORTCUT DIR
  ${If} ${FileExists} "${DIR}\${DANIL_LEGACY_PRODUCTNAME}.lnk"
    StrCpy $R4 0
    !insertmacro IsShortcutTarget "${DIR}\${DANIL_LEGACY_PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $0
    ${If} $0 = 1
      StrCpy $R4 1
    ${EndIf}
    ${If} $R4 = 0
      !insertmacro IsShortcutTarget "${DIR}\${DANIL_LEGACY_PRODUCTNAME}.lnk" "$INSTDIR\${DANIL_LEGACY_WINDOW}"
      Pop $0
      ${If} $0 = 1
        StrCpy $R4 1
      ${EndIf}
    ${EndIf}
    ${If} $R4 = 0
    ${AndIf} $DANIL_OLD_INSTALL_DIR != ""
      !insertmacro IsShortcutTarget "${DIR}\${DANIL_LEGACY_PRODUCTNAME}.lnk" "$DANIL_OLD_INSTALL_DIR\${MAINBINARYNAME}.exe"
      Pop $0
      ${If} $0 = 1
        StrCpy $R4 1
      ${EndIf}
      ${If} $R4 = 0
        !insertmacro IsShortcutTarget "${DIR}\${DANIL_LEGACY_PRODUCTNAME}.lnk" "$DANIL_OLD_INSTALL_DIR\${DANIL_LEGACY_WINDOW}"
        Pop $0
        ${If} $0 = 1
          StrCpy $R4 1
        ${EndIf}
      ${EndIf}
    ${EndIf}
    ${If} $R4 = 1
      Delete "${DIR}\${DANIL_LEGACY_PRODUCTNAME}.lnk"
      Delete "${DIR}\${PRODUCTNAME}.lnk"
      CreateShortCut "${DIR}\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    ${EndIf}
  ${EndIf}
!macroend

; En actualizaciones silenciosas `/S /UPDATE` desde 0.3.x, Danil.lnk ya existe pero
; puede apuntar a `${DANIL_LEGACY_WINDOW}` o a la carpeta heredada `$DANIL_OLD_INSTALL_DIR`:
; se reescribe para apuntar a `$INSTDIR\${MAINBINARYNAME}.exe`.
!macro DANIL_FIX_LEGACY_SHORTCUT DIR
  ${If} ${FileExists} "${DIR}\${PRODUCTNAME}.lnk"
    StrCpy $R4 0
    !insertmacro IsShortcutTarget "${DIR}\${PRODUCTNAME}.lnk" "$INSTDIR\${DANIL_LEGACY_WINDOW}"
    Pop $0
    ${If} $0 = 1
      StrCpy $R4 1
    ${EndIf}
    ${If} $R4 = 0
    ${AndIf} $DANIL_OLD_INSTALL_DIR != ""
      !insertmacro IsShortcutTarget "${DIR}\${PRODUCTNAME}.lnk" "$DANIL_OLD_INSTALL_DIR\${MAINBINARYNAME}.exe"
      Pop $0
      ${If} $0 = 1
        StrCpy $R4 1
      ${EndIf}
      ${If} $R4 = 0
        !insertmacro IsShortcutTarget "${DIR}\${PRODUCTNAME}.lnk" "$DANIL_OLD_INSTALL_DIR\${DANIL_LEGACY_WINDOW}"
        Pop $0
        ${If} $0 = 1
          StrCpy $R4 1
        ${EndIf}
      ${EndIf}
    ${EndIf}
    ${If} $R4 = 1
      Delete "${DIR}\${PRODUCTNAME}.lnk"
      CreateShortCut "${DIR}\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    ${EndIf}
  ${EndIf}
!macroend

; Retira la carpeta heredada `$DANIL_OLD_INSTALL_DIR` solo tras confirmar que la copia
; nueva existe en `$INSTDIR`. Respeta el invariante de motores primero (`old_*engine.exe`):
; nunca borra `work-tools` ni ventanas apartadas mientras un motor 0.3.7 siga vivo.
; Si un proceso anterior sigue abierto (p. ej. `/S /UPDATE`), deja copia firmada de
; `${MAINBINARYNAME}.exe` como relevo para que al reiniciar abra `$INSTDIR` y barra la vieja.
!macro DANIL_RETIRE_OLD_DIR
  ${If} $DANIL_OLD_INSTALL_DIR != ""
  ${AndIf} $DANIL_OLD_INSTALL_DIR != $INSTDIR
    StrCpy $R8 "$DANIL_OLD_INSTALL_DIR\old_"
    ${If} ${FileExists} "$DANIL_OLD_INSTALL_DIR\old_${MAINBINARYNAME}.exe"
    ${OrIf} ${FileExists} "$DANIL_OLD_INSTALL_DIR\old_${DANIL_LEGACY_WINDOW}"
    ${OrIf} ${FileExists} "$DANIL_OLD_INSTALL_DIR\old_danil-engine.exe"
    ${OrIf} ${FileExists} "$DANIL_OLD_INSTALL_DIR\old_${DANIL_LEGACY_ENGINE}"
    ${OrIf} ${FileExists} "$DANIL_OLD_INSTALL_DIR\old_danil.exe"
    ${OrIf} ${FileExists} "$DANIL_OLD_INSTALL_DIR\old_kn.exe"
    ${OrIf} ${FileExists} "$DANIL_OLD_INSTALL_DIR\old_danil-auth.exe"
      System::Call 'kernel32::GetTickCount()i.R9'
      StrCpy $R8 "$DANIL_OLD_INSTALL_DIR\old_$R9_"
    ${EndIf}
    ${If} ${FileExists} "$DANIL_OLD_INSTALL_DIR\${MAINBINARYNAME}.exe"
      Rename "$DANIL_OLD_INSTALL_DIR\${MAINBINARYNAME}.exe" "$R8${MAINBINARYNAME}.exe"
    ${EndIf}
    ${If} ${FileExists} "$DANIL_OLD_INSTALL_DIR\${DANIL_LEGACY_WINDOW}"
      Rename "$DANIL_OLD_INSTALL_DIR\${DANIL_LEGACY_WINDOW}" "$R8${DANIL_LEGACY_WINDOW}"
    ${EndIf}
    ${If} ${FileExists} "$DANIL_OLD_INSTALL_DIR\danil-engine.exe"
      Rename "$DANIL_OLD_INSTALL_DIR\danil-engine.exe" "$R8danil-engine.exe"
    ${EndIf}
    ${If} ${FileExists} "$DANIL_OLD_INSTALL_DIR\${DANIL_LEGACY_ENGINE}"
      Rename "$DANIL_OLD_INSTALL_DIR\${DANIL_LEGACY_ENGINE}" "$R8${DANIL_LEGACY_ENGINE}"
    ${EndIf}
    ${If} ${FileExists} "$DANIL_OLD_INSTALL_DIR\danil.exe"
      Rename "$DANIL_OLD_INSTALL_DIR\danil.exe" "$R8danil.exe"
    ${EndIf}
    ${If} ${FileExists} "$DANIL_OLD_INSTALL_DIR\kn.exe"
      Rename "$DANIL_OLD_INSTALL_DIR\kn.exe" "$R8kn.exe"
    ${EndIf}
    ${If} ${FileExists} "$DANIL_OLD_INSTALL_DIR\danil-auth.exe"
      Rename "$DANIL_OLD_INSTALL_DIR\danil-auth.exe" "$R8danil-auth.exe"
    ${EndIf}
    Delete "$DANIL_OLD_INSTALL_DIR\uninstall.exe"
    ; Motores primero: si algún motor apartado sigue en uso, conservar su ventana apartada y `work-tools`.
    Delete "$DANIL_OLD_INSTALL_DIR\old_*danil-engine.exe"
    Delete "$DANIL_OLD_INSTALL_DIR\old_*${DANIL_LEGACY_ENGINE}"
    ${IfNot} ${FileExists} "$DANIL_OLD_INSTALL_DIR\old_*danil-engine.exe"
    ${AndIfNot} ${FileExists} "$DANIL_OLD_INSTALL_DIR\old_*${DANIL_LEGACY_ENGINE}"
      Delete "$DANIL_OLD_INSTALL_DIR\old_*.exe"
      RMDir /r "$DANIL_OLD_INSTALL_DIR\work-tools"
    ${EndIf}
    ${If} ${FileExists} "$DANIL_OLD_INSTALL_DIR\old_*.exe"
      ; Hay un proceso previo abierto desde la carpeta heredada: colocamos el relevo
      ; firmado para que `0.3.7` (o `0.2.x`) detecte `update_pending()` y relance en `$INSTDIR`.
      CopyFiles /SILENT "$INSTDIR\${MAINBINARYNAME}.exe" "$DANIL_OLD_INSTALL_DIR\${MAINBINARYNAME}.exe"
      ${If} ${FileExists} "$DANIL_OLD_INSTALL_DIR\old_*${DANIL_LEGACY_WINDOW}"
        CopyFiles /SILENT "$INSTDIR\${MAINBINARYNAME}.exe" "$DANIL_OLD_INSTALL_DIR\${DANIL_LEGACY_WINDOW}"
      ${EndIf}
    ${Else}
      RMDir "$DANIL_OLD_INSTALL_DIR"
    ${EndIf}
  ${EndIf}
!macroend

; Después de confirmar que la instalación nueva existe en `$INSTDIR`: retira las claves
; heredadas, actualiza accesos directos y autoarranque (`Run`), y retira la carpeta vieja.
; Si `$INSTDIR\${MAINBINARYNAME}.exe` no existiera, no toca nada (rollback limpio).
!macro DANIL_RETIRE_LEGACY
  ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    ReadRegStr $R7 SHCTX "${MANUKEY}\${DANIL_LEGACY_PRODUCTNAME}" ""
    ${If} $R7 != ""
      StrCpy $R5 $R7 1 -1
      ${If} $R5 == "\"
        StrCpy $R7 $R7 -1
      ${EndIf}
      ${If} $R7 == $INSTDIR
      ${OrIf} $R7 == $DANIL_OLD_INSTALL_DIR
        DeleteRegKey SHCTX "Software\Microsoft\Windows\CurrentVersion\Uninstall\${DANIL_LEGACY_PRODUCTNAME}"
        DeleteRegKey SHCTX "${MANUKEY}\${DANIL_LEGACY_PRODUCTNAME}"
      ${EndIf}
    ${EndIf}
    ; Autoarranque heredado en `Run`: borrar solo si apunta a nuestra instalación,
    ; migrando a `Run\${PRODUCTNAME}` si aún no existía.
    ReadRegStr $R5 SHCTX "Software\Microsoft\Windows\CurrentVersion\Run" "${DANIL_LEGACY_PRODUCTNAME}"
    ${If} $R5 != ""
      StrCpy $R4 0
      ${If} $R5 == '"$INSTDIR\${MAINBINARYNAME}.exe"'
      ${OrIf} $R5 == "$INSTDIR\${MAINBINARYNAME}.exe"
      ${OrIf} $R5 == '"$INSTDIR\${DANIL_LEGACY_WINDOW}"'
      ${OrIf} $R5 == "$INSTDIR\${DANIL_LEGACY_WINDOW}"
        StrCpy $R4 1
      ${EndIf}
      ${If} $R4 = 0
      ${AndIf} $DANIL_OLD_INSTALL_DIR != ""
        ${If} $R5 == '"$DANIL_OLD_INSTALL_DIR\${MAINBINARYNAME}.exe"'
        ${OrIf} $R5 == "$DANIL_OLD_INSTALL_DIR\${MAINBINARYNAME}.exe"
        ${OrIf} $R5 == '"$DANIL_OLD_INSTALL_DIR\${DANIL_LEGACY_WINDOW}"'
        ${OrIf} $R5 == "$DANIL_OLD_INSTALL_DIR\${DANIL_LEGACY_WINDOW}"
          StrCpy $R4 1
        ${EndIf}
      ${EndIf}
      ${If} $R4 = 1
        DeleteRegValue SHCTX "Software\Microsoft\Windows\CurrentVersion\Run" "${DANIL_LEGACY_PRODUCTNAME}"
        ReadRegStr $R6 SHCTX "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
        ${If} $R6 == ""
          WriteRegStr SHCTX "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}" '"$INSTDIR\${MAINBINARYNAME}.exe"'
        ${EndIf}
      ${EndIf}
    ${EndIf}
    ReadRegStr $R5 SHCTX "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
    ${If} $R5 != ""
      StrCpy $R4 0
      ${If} $R5 == '"$INSTDIR\${DANIL_LEGACY_WINDOW}"'
      ${OrIf} $R5 == "$INSTDIR\${DANIL_LEGACY_WINDOW}"
        StrCpy $R4 1
      ${EndIf}
      ${If} $R4 = 0
      ${AndIf} $DANIL_OLD_INSTALL_DIR != ""
        ${If} $R5 == '"$DANIL_OLD_INSTALL_DIR\${MAINBINARYNAME}.exe"'
        ${OrIf} $R5 == "$DANIL_OLD_INSTALL_DIR\${MAINBINARYNAME}.exe"
        ${OrIf} $R5 == '"$DANIL_OLD_INSTALL_DIR\${DANIL_LEGACY_WINDOW}"'
        ${OrIf} $R5 == "$DANIL_OLD_INSTALL_DIR\${DANIL_LEGACY_WINDOW}"
          StrCpy $R4 1
        ${EndIf}
      ${EndIf}
      ${If} $R4 = 1
        WriteRegStr SHCTX "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}" '"$INSTDIR\${MAINBINARYNAME}.exe"'
      ${EndIf}
    ${EndIf}
    !insertmacro DANIL_RENAME_LEGACY_SHORTCUT "$SMPROGRAMS"
    !insertmacro DANIL_RENAME_LEGACY_SHORTCUT "$DESKTOP"
    !insertmacro DANIL_RETIRE_OLD_DIR
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro DANIL_SET_ASIDE "${MAINBINARYNAME}.exe"
!macroend

; The app shows its own notice; silent and passive runs come from it.
!macro NSIS_HOOK_POSTINSTALL
  !insertmacro DANIL_RETIRE_LEGACY
  !insertmacro DANIL_FIX_LEGACY_SHORTCUT "$SMPROGRAMS"
  !insertmacro DANIL_FIX_LEGACY_SHORTCUT "$DESKTOP"
  !insertmacro DANIL_SWEEP
  StrCpy $R3 0
  ${If} ${FileExists} "$INSTDIR\old_*.exe"
    StrCpy $R3 1
  ${EndIf}
  ${If} $DANIL_OLD_INSTALL_DIR != ""
  ${AndIf} ${FileExists} "$DANIL_OLD_INSTALL_DIR\old_*.exe"
    StrCpy $R3 1
  ${EndIf}
  ${If} $R3 = 1
  ${AndIfNot} ${Silent}
  ${AndIf} $PassiveMode <> 1
    MessageBox MB_OK|MB_ICONINFORMATION "Danil ${VERSION} is installed. Restart Danil to use it. If tasks are working, Danil will offer to restart when they finish.$\r$\n$\r$\nDanil ${VERSION} quedó instalado. Reinicia Danil para usarlo. Si hay tareas trabajando, Danil te avisará para reiniciar cuando terminen."
    ; The finish page would run a second window next to the open one; its shortcut box is checked by default.
    Call CreateOrUpdateDesktopShortcut
    ; Without it, Quit exits with 2, as if the script had aborted.
    SetErrorLevel 0
    Quit
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $EXEDIR != $INSTDIR
    !insertmacro DANIL_STOP_ENGINE "$INSTDIR\${MAINBINARYNAME}.exe"
  ${EndIf}
!macroend

; The engine keeps older tool trees while turns use them, so the template's per-file
; delete leaves them behind. Only a real uninstall (a temporary copy) removes them all.
!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro DANIL_SWEEP
  ${If} $EXEDIR != $INSTDIR
    RMDir /r "$INSTDIR\work-tools"
  ${EndIf}
!macroend
