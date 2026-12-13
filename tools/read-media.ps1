# Read currently playing music (title/artist/app/position/duration) for the pomodoro panel.
# Primary: Windows SMTC (GlobalSystemMediaTransportControls) - works even when the player
#          is minimized to tray, returns real metadata AND playback position.
# Fallback: UI Automation on top-level window titles ("Song - Artist"), no position.
# Output: one-line JSON  {"title":"","artist":"","app":"","pos":0,"dur":0,"state":"playing"}

$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

function EmitJson($o) {
  Write-Output ($o | ConvertTo-Json -Compress)
  exit
}

# ---------- 1) SMTC ----------
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime -ErrorAction Stop
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
      $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]

  function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    $netTask.Result
  }

  [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
  $mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])

  # Prefer an actually-playing session, else the current one.
  $s = $null
  foreach ($x in $mgr.GetSessions()) {
    $pb = $x.GetPlaybackInfo()
    if ($pb -and $pb.PlaybackStatus -eq 4) { $s = $x; break }   # 4 = Playing
  }
  if ($null -eq $s) { $s = $mgr.GetCurrentSession() }

  if ($null -ne $s) {
    $props = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    $pos = 0.0
    $dur = 0.0
    $state = "paused"
    try {
      $tl = $s.GetTimelineProperties()
      if ($tl) {
        $pos = [math]::Round($tl.Position.TotalSeconds, 1)
        $dur = [math]::Round($tl.EndTime.TotalSeconds, 1)
      }
    } catch { }
    try {
      $pb2 = $s.GetPlaybackInfo()
      if ($pb2) {
        switch ([int]$pb2.PlaybackStatus) {
          4 { $state = "playing" }
          5 { $state = "paused" }
          default { $state = "stopped" }
        }
      }
    } catch { }

    if ($props -and $props.Title) {
      EmitJson ([ordered]@{
          title  = [string]$props.Title
          artist = [string]$props.Artist
          app    = [string]$s.SourceAppUserModelId
          pos    = $pos
          dur    = $dur
          state  = $state
        })
    }
  }
} catch { }

# ---------- 2) Fallback: window titles (no position info) ----------
try {
  Add-Type -AssemblyName UIAutomationClient -ErrorAction Stop
  Add-Type -AssemblyName UIAutomationTypes -ErrorAction Stop

  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)

  $musicProcs = @('cloudmusic', 'QQMusic', 'kugou', 'kuwo', 'Spotify', 'iTunes', 'wmplayer', 'foobar2000')
  $best = ""

  foreach ($w in $all) {
    $wpid = $w.Current.ProcessId
    $p = Get-Process -Id $wpid -ErrorAction SilentlyContinue
    if ($null -eq $p) { continue }
    $pn = $p.ProcessName
    $isMusic = $false
    foreach ($m in $musicProcs) { if ($pn -like "*$m*") { $isMusic = $true; break } }
    if (-not $isMusic) { continue }

    $name = [string]$w.Current.Name
    if (-not $name) { continue }
    $lower = $name.ToLower()
    if ($lower -eq 'desktoplyrics' -or $name -match 'Lyrics') { continue }
    if ($name -match ' - ') { $best = $name; break }
    if (-not $best) { $best = $name }
  }

  if (-not $best) { Write-Output "null"; exit }

  $t = $best
  $a = ""
  $parts = $best -split ' - '
  if ($parts.Count -ge 2) {
    $t = $parts[0].Trim()
    $a = $parts[1].Trim()
  }
  EmitJson ([ordered]@{ title = $t; artist = $a; app = ""; pos = 0.0; dur = 0.0; state = "unknown" })
}
catch {
  Write-Output "null"
}
