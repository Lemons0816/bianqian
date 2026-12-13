' 桌面便签 · 双击启动（无黑窗闪现）
' 优先用"安装版"（已安装到本地，原地运行，启动最快，不会每次自解压）
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
base = fso.GetParentFolderName(WScript.ScriptFullName)
installed = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\便签\便签.exe"
electron = base & "\node_modules\electron\dist\electron.exe"

If fso.FileExists(installed) Then
  sh.CurrentDirectory = fso.GetParentFolderName(installed)
  sh.Run """" & installed & """", 0, False
ElseIf fso.FileExists(electron) Then
  sh.CurrentDirectory = base
  sh.Run """" & electron & """ """ & base & """", 0, False
Else
  MsgBox "未找到便签程序。请先安装便签，或在便签目录执行：npm install", 48, "桌面便签"
End If
