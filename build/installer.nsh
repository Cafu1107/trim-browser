; Removes Trim's browser registration (src/main/defaultbrowser.js) on uninstall.
; An update also runs the old uninstaller; the registration stays then.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Clients\StartMenuInternet\Trim"
    DeleteRegValue HKCU "Software\RegisteredApplications" "Trim"
    DeleteRegKey HKCU "Software\Classes\TrimURL"
    DeleteRegKey HKCU "Software\Classes\TrimHTML"
  ${endIf}
!macroend
