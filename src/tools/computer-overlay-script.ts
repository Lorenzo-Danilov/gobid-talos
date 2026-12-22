/**
 * The Windows side of the Computer Use overlay: a PowerShell/WPF process that reads one JSON event per line on stdin.
 * Two click-through, never-activated, topmost windows: a cursor that glides to where Talos acts (a ring pulses on a click)
 * and an ice-glass panel at the bottom right that shows the keys pressed for a moment. Coordinates are physical screen pixels,
 * the same as UI Automation bounds. EOF on stdin closes it.
 */
export const COMPUTER_OVERLAY_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TalosOverlay {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L; public int T; public int R; public int B; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int Size; public RECT Monitor; public RECT Work; public uint Flags; }
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int i, int v);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT p, uint f);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO i);
  [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr m, int t, out uint x, out uint y);
  // Clicks go through, it never takes focus, never shows in Alt+Tab.
  public static void Passthrough(IntPtr h) { SetWindowLong(h, -20, GetWindowLong(h, -20) | 0x20 | 0x80000 | 0x80 | 0x08000000); }
  public static void Place(IntPtr h, int x, int y, int w, int ht) { SetWindowPos(h, new IntPtr(-1), x, y, w, ht, 0x0010 | 0x0040 | 0x0200); }
  public static void Move(IntPtr h, int x, int y) { SetWindowPos(h, new IntPtr(-1), x, y, 0, 0, 0x0001 | 0x0010 | 0x0040 | 0x0200); }
  public static int[] Cursor() { POINT p; GetCursorPos(out p); return new int[] { p.X, p.Y }; }
  static IntPtr At(int x, int y) { POINT p; p.X = x; p.Y = y; return MonitorFromPoint(p, 2); }
  public static double Scale(int x, int y) { uint dx, dy; try { if (GetDpiForMonitor(At(x, y), 0, out dx, out dy) == 0) return dx / 96.0; } catch {} return 1.0; }
  public static int[] Work(int x, int y) { MONITORINFO i = new MONITORINFO(); i.Size = Marshal.SizeOf(typeof(MONITORINFO)); GetMonitorInfo(At(x, y), ref i); return new int[] { i.Work.L, i.Work.T, i.Work.R, i.Work.B }; }
}
'@
try { [void][TalosOverlay]::SetThreadDpiAwarenessContext([IntPtr](-4)) } catch {}

function Brush([string]$c) { $b = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.ColorConverter]::ConvertFromString($c)); $b.Freeze(); $b }
function Shadow([string]$c, [double]$blur, [double]$depth, [double]$opacity) {
  $e = New-Object System.Windows.Media.Effects.DropShadowEffect
  $e.Color = [System.Windows.Media.ColorConverter]::ConvertFromString($c); $e.BlurRadius = $blur; $e.ShadowDepth = $depth; $e.Opacity = $opacity; $e.Direction = 270
  $e
}
function Overlay {
  $w = New-Object System.Windows.Window
  $w.WindowStyle = 'None'; $w.AllowsTransparency = $true; $w.Background = [System.Windows.Media.Brushes]::Transparent
  $w.Topmost = $true; $w.ShowInTaskbar = $false; $w.ShowActivated = $false; $w.Focusable = $false; $w.ResizeMode = 'NoResize'
  $w.Opacity = 0; $w.Left = -20000; $w.Top = -20000; $w.Width = 8; $w.Height = 8
  $w
}

$ICE = '#7FD3F7'; $INK = '#0B2A3A'

# The cursor: an arrow with an ice glow, its tip at the middle of a 96x96 box so the ring can grow around it.
$canvas = New-Object System.Windows.Controls.Canvas; $canvas.Width = 96; $canvas.Height = 96
$ring = New-Object System.Windows.Shapes.Ellipse; $ring.Width = 40; $ring.Height = 40
$ring.Stroke = Brush $ICE; $ring.StrokeThickness = 3; $ring.Fill = Brush '#337FD3F7'; $ring.Opacity = 0
$ringScale = New-Object System.Windows.Media.ScaleTransform 0.3, 0.3, 20, 20; $ring.RenderTransform = $ringScale
[System.Windows.Controls.Canvas]::SetLeft($ring, 28); [System.Windows.Controls.Canvas]::SetTop($ring, 28)
$arrow = New-Object System.Windows.Shapes.Path
$arrow.Data = [System.Windows.Media.Geometry]::Parse('M0,0 L0,25 L6.4,19 L10.8,28.6 L15,26.8 L10.7,17.4 L19,17.4 Z')
$arrow.Fill = Brush '#FFFFFFFF'; $arrow.Stroke = Brush $INK; $arrow.StrokeThickness = 1.6; $arrow.StrokeLineJoin = 'Round'
$arrow.Effect = Shadow $ICE 14 0 1
[System.Windows.Controls.Canvas]::SetLeft($arrow, 48); [System.Windows.Controls.Canvas]::SetTop($arrow, 48)
[void]$canvas.Children.Add($ring); [void]$canvas.Children.Add($arrow)
$box = New-Object System.Windows.Controls.Viewbox; $box.Stretch = 'Fill'; $box.Child = $canvas
$pointer = Overlay; $pointer.Content = $box

# The keys: ice glass at the bottom right of the screen Talos acts on.
$row = New-Object System.Windows.Controls.StackPanel; $row.Orientation = 'Horizontal'; $row.VerticalAlignment = 'Center'
$glass = New-Object System.Windows.Controls.Border
$glass.CornerRadius = 18; $glass.Padding = '14,10,14,10'; $glass.BorderThickness = 1
$fill = New-Object System.Windows.Media.LinearGradientBrush
$fill.StartPoint = '0,0'; $fill.EndPoint = '0,1'
$fill.GradientStops.Add((New-Object System.Windows.Media.GradientStop ([System.Windows.Media.ColorConverter]::ConvertFromString('#C8F4FCFF')), 0))
$fill.GradientStops.Add((New-Object System.Windows.Media.GradientStop ([System.Windows.Media.ColorConverter]::ConvertFromString('#A6D6EEF8')), 1))
$glass.Background = $fill; $glass.BorderBrush = Brush '#E6FFFFFF'; $glass.Effect = Shadow $INK 22 4 0.28
$glass.Child = $row; $glass.Margin = '24'
$keys = Overlay; $keys.SizeToContent = 'WidthAndHeight'; $keys.Content = $glass

# Dive: what is heard, in a black island at the top. A capsule with a beating dot while listening, it morphs wide with the
# transcript, bounces when the text is sent, then shrinks back.
$dot = New-Object System.Windows.Shapes.Ellipse; $dot.Width = 10; $dot.Height = 10; $dot.Fill = Brush $ICE; $dot.Effect = Shadow $ICE 12 0 1
$dotScale = New-Object System.Windows.Media.ScaleTransform 1, 1, 5, 5; $dot.RenderTransform = $dotScale; $dot.VerticalAlignment = 'Center'
$said = New-Object System.Windows.Controls.TextBlock; $said.FontFamily = 'Segoe UI'; $said.FontSize = 15; $said.FontWeight = 'SemiBold'
$said.Foreground = Brush '#FFF4FBFF'; $said.VerticalAlignment = 'Center'; $said.Margin = '10,0,0,0'; $said.TextTrimming = 'CharacterEllipsis'; $said.Opacity = 0
$line = New-Object System.Windows.Controls.StackPanel; $line.Orientation = 'Horizontal'; $line.HorizontalAlignment = 'Left'; $line.VerticalAlignment = 'Center'; $line.Margin = '17,0,16,0'
[void]$line.Children.Add($dot); [void]$line.Children.Add($said)
$pill = New-Object System.Windows.Controls.Border; $pill.Background = Brush '#F50B0F14'; $pill.BorderBrush = Brush '#407FD3F7'; $pill.BorderThickness = 1
$pill.HorizontalAlignment = 'Center'; $pill.VerticalAlignment = 'Top'; $pill.Margin = '0,8,0,0'; $pill.ClipToBounds = $true; $pill.Child = $line
$pill.Width = 0; $pill.Height = 30; $pill.CornerRadius = 15; $pill.Effect = Shadow '#000000' 18 3 0.35
$stage = New-Object System.Windows.Controls.Grid; $stage.Width = 720; $stage.Height = 84; [void]$stage.Children.Add($pill)
$stageBox = New-Object System.Windows.Controls.Viewbox; $stageBox.Stretch = 'Fill'; $stageBox.Child = $stage
$island = Overlay; $island.Content = $stageBox

function Cap([string]$label) {
  $t = New-Object System.Windows.Controls.TextBlock; $t.Text = $label
  $t.FontFamily = 'Segoe UI'; $t.FontWeight = 'SemiBold'; $t.FontSize = 17; $t.Foreground = Brush $INK
  $c = New-Object System.Windows.Controls.Border; $c.Child = $t; $c.CornerRadius = 8; $c.Padding = '10,4,10,5'
  $c.Background = Brush '#8CFFFFFF'; $c.BorderBrush = Brush '#F2FFFFFF'; $c.BorderThickness = '1,1,1,2'; $c.MinWidth = 34
  $t.HorizontalAlignment = 'Center'
  $c
}
function Word([string]$label, [double]$size, [string]$color) {
  $t = New-Object System.Windows.Controls.TextBlock; $t.Text = $label; $t.FontFamily = 'Segoe UI'; $t.FontSize = $size
  $t.Foreground = Brush $color; $t.VerticalAlignment = 'Center'; $t.Margin = '6,0,6,0'
  $t
}

$clock = [System.Diagnostics.Stopwatch]::StartNew()
$s = @{ x = 0.0; y = 0.0; fromX = 0.0; fromY = 0.0; toX = 0.0; toY = 0.0; moveAt = -1.0; moveMs = 420.0; placed = $false;
  pulse = $null; pulseAt = -1.0; lastPoint = -100000.0; keysAt = -100000.0; keysShown = $false; scale = 1.0; size = 96; spotX = 0; spotY = 0;
  voice = 'off'; voiceAt = 0.0; w = 0.0; h = 30.0; vw = 0.0; vh = 0.0; tw = 0.0; th = 30.0 }

$pointer.Show(); $keys.Show(); $island.Show()
$ph = (New-Object System.Windows.Interop.WindowInteropHelper $pointer).Handle
$kh = (New-Object System.Windows.Interop.WindowInteropHelper $keys).Handle
$ih = (New-Object System.Windows.Interop.WindowInteropHelper $island).Handle
[TalosOverlay]::Passthrough($ph); [TalosOverlay]::Passthrough($kh); [TalosOverlay]::Passthrough($ih)

function PlacePointer([double]$x, [double]$y) {
  $scale = [TalosOverlay]::Scale([int]$x, [int]$y)
  if ($scale -ne $s.scale) { $s.scale = $scale; $s.size = [int](96 * $scale) }
  $half = [int]($s.size / 2)
  [TalosOverlay]::Place($ph, [int]$x - $half, [int]$y - $half, $s.size, $s.size)
}
function Ease([double]$t) { 1 - [Math]::Pow(1 - $t, 3) }

function ShowKeys($ev) {
  $row.Children.Clear()
  if ($ev.chords) {
    $first = $true
    foreach ($chord in $ev.chords) {
      if (-not $first) { [void]$row.Children.Add((Word ([string][char]0x203A) 20 '#5A7F92')) }
      $first = $false
      $k = 0
      foreach ($key in $chord) {
        if ($k -gt 0) { [void]$row.Children.Add((Word '+' 16 '#3D6375')) }
        [void]$row.Children.Add((Cap ([string]$key))); $k++
      }
    }
    if ($ev.times -gt 1) { [void]$row.Children.Add((Word (([string][char]0x00D7) + $ev.times) 16 '#3D6375')) }
  }
  if ($ev.label) { [void]$row.Children.Add((Word ([string]$ev.label) 16 $INK)) }
  $keys.UpdateLayout()
  $source = [System.Windows.PresentationSource]::FromVisual($keys)
  $m = if ($source) { $source.CompositionTarget.TransformToDevice.M11 } else { 1.0 }
  $w = [int]($keys.ActualWidth * $m); $h = [int]($keys.ActualHeight * $m)
  $at = if ($s.placed) { @([int]$s.x, [int]$s.y) } else { [TalosOverlay]::Cursor() }
  $work = [TalosOverlay]::Work($at[0], $at[1])
  [TalosOverlay]::Move($kh, $work[2] - $w, $work[3] - $h)
  $s.keysAt = $clock.Elapsed.TotalMilliseconds; $s.keysShown = $true
}

function PlaceIsland {
  $c = [TalosOverlay]::Cursor(); $work = [TalosOverlay]::Work($c[0], $c[1]); $sc = [TalosOverlay]::Scale($c[0], $c[1])
  $w = [int](720 * $sc); $h = [int](84 * $sc)
  [TalosOverlay]::Place($ih, [int](($work[0] + $work[2] - $w) / 2), $work[1], $w, $h)
}

function Voice($ev) {
  $state = [string]$ev.state; $text = [string]$ev.text
  if ($state -eq 'partial' -and -not $text.Trim()) { $state = 'listening' }
  if ($s.voice -eq 'off' -and $state -ne 'off') { PlaceIsland }
  $s.voice = $state; $s.voiceAt = $clock.Elapsed.TotalMilliseconds
  if ($state -eq 'partial' -or $state -eq 'sent') {
    $text = $text.Trim(); if ($text.Length -gt 72) { $text = '...' + $text.Substring($text.Length - 69) }
    $said.Text = $text
    $said.MaxWidth = [double]::PositiveInfinity
    $said.Measure((New-Object System.Windows.Size ([double]::PositiveInfinity), ([double]::PositiveInfinity)))
    $s.tw = [Math]::Min(680, [Math]::Max(120, $said.DesiredSize.Width + 62)); $s.th = 40
    if ($state -eq 'sent') { $s.vh += 4.0; $s.vw += 6.0; $dot.Fill = Brush '#8CF5C8' } else { $dot.Fill = Brush $ICE }
  } elseif ($state -eq 'listening') { $s.tw = 44; $s.th = 30; $said.Text = ''; $dot.Fill = Brush $ICE }
  else { $s.tw = 0; $s.th = 30 }
}

function Point($ev) {
  $now = $clock.Elapsed.TotalMilliseconds
  if (-not $s.placed -or ($now - $s.lastPoint) -gt 6000) {
    $c = [TalosOverlay]::Cursor(); $s.x = [double]$c[0]; $s.y = [double]$c[1]; $s.placed = $true
  }
  $s.fromX = $s.x; $s.fromY = $s.y; $s.toX = [double]$ev.x; $s.toY = [double]$ev.y
  $d = [Math]::Sqrt([Math]::Pow($s.toX - $s.fromX, 2) + [Math]::Pow($s.toY - $s.fromY, 2))
  $s.moveMs = [Math]::Min(700, [Math]::Max(180, 160 + $d * 0.35))
  $s.moveAt = $now; $s.lastPoint = $now
  $s.pulse = [string]$ev.kind; $s.pulseAt = -1.0
  if ($ev.toX -ne $null) { $s.dragX = [double]$ev.toX; $s.dragY = [double]$ev.toY } else { $s.dragX = $null }
}

$stdin = New-Object System.IO.StreamReader ([Console]::OpenStandardInput()), (New-Object System.Text.UTF8Encoding $false)
$s.read = $stdin.ReadLineAsync()

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(15)
$timer.Add_Tick({
  try {
    while ($s.read.IsCompleted) {
      $line = $s.read.Result
      if ($line -eq $null) { $timer.Stop(); [System.Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown(); return }
      $s.read = $stdin.ReadLineAsync()
      if ($line.Trim() -eq '') { continue }
      $ev = $line | ConvertFrom-Json
      if ($ev.t -eq 'point') { Point $ev }
      elseif ($ev.t -eq 'keys') { ShowKeys $ev }
      elseif ($ev.t -eq 'voice') { Voice $ev }
      elseif ($ev.t -eq 'bye') { $timer.Stop(); [System.Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown(); return }
    }
    $now = $clock.Elapsed.TotalMilliseconds
    if ($s.moveAt -ge 0) {
      $t = [Math]::Min(1.0, ($now - $s.moveAt) / $s.moveMs); $e = Ease $t
      $s.x = $s.fromX + ($s.toX - $s.fromX) * $e; $s.y = $s.fromY + ($s.toY - $s.fromY) * $e
      if ($t -ge 1.0) {
        $s.moveAt = -1.0
        if ($s.dragX -ne $null) { $s.fromX = $s.x; $s.fromY = $s.y; $s.toX = $s.dragX; $s.toY = $s.dragY; $s.dragX = $null; $s.moveAt = $now; $s.moveMs = 520 }
        elseif ($s.pulse -in @('click', 'double', 'right', 'focus', 'type', 'drop')) { $s.pulseAt = $now }
      }
    }
    if ($s.placed) { PlacePointer $s.x $s.y }
    $idle = $now - $s.lastPoint
    $pointer.Opacity = if ($idle -lt 5000) { 1.0 } elseif ($idle -lt 5600) { 1.0 - ($idle - 5000) / 600 } else { 0.0 }
    if ($s.pulseAt -ge 0) {
      $p = ($now - $s.pulseAt) / 520
      if ($p -ge 1) { $s.pulseAt = -1.0; $ring.Opacity = 0 }
      else {
        $grow = 0.35 + 1.05 * (Ease $p); $ringScale.ScaleX = $grow; $ringScale.ScaleY = $grow; $ring.Opacity = 0.95 * (1 - $p)
        if ($s.pulse -eq 'double' -and $p -gt 0.5 -and -not $s.again) { $s.again = $true; $s.pulseAt = $now - 0.0 }
      }
    } else { $s.again = $false }
    $shown = $now - $s.keysAt
    $keys.Opacity = if ($shown -lt 1700) { [Math]::Min(1.0, $shown / 120) } elseif ($shown -lt 2100) { 1.0 - ($shown - 1700) / 400 } else { 0.0 }
    if ($s.voice -ne 'off' -or $s.w -gt 0.5 -or [Math]::Abs($s.vw) -gt 0.05) {
      if ($s.voice -eq 'sent' -and ($now - $s.voiceAt) -gt 1800) { $s.voice = 'listening'; $s.tw = 44; $s.th = 30; $dot.Fill = Brush $ICE }
      # A spring, slightly underdamped: the island overshoots a little and settles, like it is made of something soft.
      $s.vw = ($s.vw + ($s.tw - $s.w) * 0.16) * 0.68; $s.w = [Math]::Max(0.0, $s.w + $s.vw)
      $s.vh = ($s.vh + ($s.th - $s.h) * 0.16) * 0.68; $s.h = [Math]::Max(1.0, $s.h + $s.vh)
      $pill.Width = $s.w; $pill.Height = $s.h; $pill.CornerRadius = New-Object System.Windows.CornerRadius ($s.h / 2)
      $said.MaxWidth = [Math]::Max(0.0, $s.w - 60)
      $want = if ($s.w -gt 90 -and $said.Text) { 1.0 } else { 0.0 }
      $said.Opacity = $said.Opacity + ($want - $said.Opacity) * 0.22
      $beat = if ($s.voice -eq 'partial') { 0.3 * [Math]::Abs([Math]::Sin($now / 130)) } else { 0.18 * [Math]::Sin($now / 420) }
      $dotScale.ScaleX = 1 + $beat; $dotScale.ScaleY = 1 + $beat
      $island.Opacity = if ($s.voice -eq 'off') { [Math]::Min(1.0, $s.w / 44) } else { 1.0 }
    }
  } catch { [Console]::Error.WriteLine($_.Exception.Message) }
})
$timer.Start()
[System.Windows.Threading.Dispatcher]::Run()
`;
