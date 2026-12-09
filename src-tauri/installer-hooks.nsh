VIAddVersionKey "CompanyName" "hostileninja"

!macro NSIS_HOOK_PREINSTALL
  ReadRegStr $R9 SHCTX "${MANUPRODUCTKEY}" ""
  ${If} $R9 == ""
    ReadRegStr $R9 SHCTX "Software\RIRA\${PRODUCTNAME}" ""
    ${If} $R9 != ""
    ${AndIf} $INSTDIR == "$LOCALAPPDATA\${PRODUCTNAME}"
    ${AndIf} ${FileExists} "$R9\${MAINBINARYNAME}.exe"
      StrCpy $INSTDIR $R9
      SetOutPath $INSTDIR
    ${EndIf}
  ${EndIf}
  DeleteRegKey SHCTX "Software\RIRA\${PRODUCTNAME}"
  DeleteRegKey /ifempty SHCTX "Software\RIRA"
!macroend

; admiralsdirective:// invite links open the installed app (src/invite.rs reads them)
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Classes\admiralsdirective" "" "URL:Admirals Directive"
  WriteRegStr HKCU "Software\Classes\admiralsdirective" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\admiralsdirective\DefaultIcon" "" '"$INSTDIR\${MAINBINARYNAME}.exe",0'
  WriteRegStr HKCU "Software\Classes\admiralsdirective\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegKey HKCU "Software\Classes\admiralsdirective"
  ${EndIf}
!macroend
