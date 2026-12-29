; DI Dive — Production Inno Setup 6 User-Scope Installer Script
; Installs silently to %LocalAppData%\DIDive with ZERO UAC prompt.
; Build via:
;   node scripts/build-sea.js --stage
;   ISCC.exe /DMyAppVersion=0.2.0-preview.8 installer\windows\di-dive-setup.iss

#ifndef MyAppName
  #define MyAppName "DI Dive"
#endif

#ifndef MyAppVersion
  #define MyAppVersion "0.2.0-preview.8"
#endif

#ifndef MyAppPublisher
  #define MyAppPublisher "Digital Intelligence Review"
#endif

#ifndef MyAppURL
  #define MyAppURL "https://digitalintelligence.review/didive"
#endif

#ifndef MyAppSupportURL
  #define MyAppSupportURL "https://github.com/Yusufchy/di-dive/issues"
#endif

#ifndef MyAppUpdatesURL
  #define MyAppUpdatesURL "https://github.com/Yusufchy/di-dive/releases"
#endif

#ifndef StageDir
  #define StageDir "..\..\dist\windows\DI-Dive"
#endif

#ifndef OutputDirPath
  #define OutputDirPath "..\..\dist\windows\installer"
#endif

[Setup]
AppId={{9F4E2B7A-3C1D-4E8B-A650-D1D17E001742}}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppSupportURL}
AppUpdatesURL={#MyAppUpdatesURL}
DefaultDirName={localappdata}\DIDive
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
; Strictly per-user install in %LocalAppData%\DIDive — ZERO UAC elevation prompt
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDirPath}
OutputBaseFilename=DI-Dive-Setup-x64-{#MyAppVersion}
SetupIconFile=..\..\assets\di-drive.ico
UninstallDisplayIcon={app}\assets\di-drive.ico
UninstallDisplayName={#MyAppName}
LicenseFile=..\..\LICENSE
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
VersionInfoVersion=0.4.0.0
VersionInfoTextVersion={#MyAppVersion}
VersionInfoCompany={#MyAppPublisher}
VersionInfoDescription={#MyAppName} Desktop Automation & AI Command Deck Setup
VersionInfoProductName={#MyAppName}
VersionInfoProductVersion=0.4.0.0
VersionInfoProductTextVersion={#MyAppVersion}

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"
Name: "startmenuicon"; Description: "Create a Start Menu shortcut"; GroupDescription: "{cm:AdditionalIcons}"
Name: "autostart"; Description: "Launch DI Dive automatically when I sign in to Windows"; GroupDescription: "Startup:"; Flags: unchecked

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autodesktop}\{#MyAppName}"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\DI-Dive-Bootstrap.ps1"" -Mode hud -Quiet"; WorkingDir: "{app}"; IconFilename: "{app}\assets\di-drive.ico"; Comment: "Launch DI Dive Command HUD & Floating Sidebar"; Tasks: desktopicon
Name: "{userprograms}\{#MyAppName}\{#MyAppName}"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\DI-Dive-Bootstrap.ps1"" -Mode hud -Quiet"; WorkingDir: "{app}"; IconFilename: "{app}\assets\di-drive.ico"; Comment: "Launch DI Dive Command HUD & Floating Sidebar"; Tasks: startmenuicon
Name: "{userprograms}\{#MyAppName}\DI Dive Doctor"; Filename: "{app}\di-dive-launcher.cmd"; Parameters: "doctor"; WorkingDir: "{app}"; IconFilename: "{app}\assets\di-drive.ico"; Comment: "Inspect DI Dive health & connected hubs"; Tasks: startmenuicon
Name: "{userprograms}\{#MyAppName}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"; Tasks: startmenuicon

[Registry]
; Opt-in per-user auto-start (HKCU only — zero UAC required)
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "DIDive"; ValueData: """{sys}\WindowsPowerShell\v1.0\powershell.exe"" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\DI-Dive-Bootstrap.ps1"" -Mode hud -NoOpen -Quiet"; Flags: uninsdeletevalue; Tasks: autostart

[Run]
; Automatically register MCP server across detected AI hosts silently
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\DI-Dive-Bootstrap.ps1"" -Mode install-hosts -Quiet"; WorkingDir: "{app}"; StatusMsg: "Registering DI Dive with detected AI hosts (Antigravity, Claude, Codex, Gemini, DeepSeek, VS Code)..."; Flags: runhidden waituntilterminated skipifdoesntexist
; Launch Dive Deck HUD & Floating Sidebar on Finish (skipped during silent install/upgrade)
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\DI-Dive-Bootstrap.ps1"" -Mode hud -Quiet"; WorkingDir: "{app}"; Description: "Launch DI Dive Command HUD && Floating Sidebar"; Flags: nowait postinstall skipifsilent

[UninstallRun]
; Cleanly remove di-drive MCP registrations from AI hosts while preserving all other servers
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\DI-Dive-Bootstrap.ps1"" -Mode uninstall-hosts -Quiet"; WorkingDir: "{app}"; RunOnceId: "DIDiveUninstallHosts"; Flags: runhidden waituntilterminated skipifdoesntexist

[UninstallDelete]
Type: filesandordirs; Name: "{app}\native\windows\bin\*.prev.*"
Type: files; Name: "{app}\BUILD-MANIFEST.json"

[Code]
procedure StopRunningNativeDaemon();
var
  ResultCode: Integer;
begin
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/IM di-drive-native.exe /F', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/IM di-drive-core.exe /F', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopRunningNativeDaemon();
  Result := '';
end;

function InitializeUninstall(): Boolean;
begin
  StopRunningNativeDaemon();
  Result := True;
end;
