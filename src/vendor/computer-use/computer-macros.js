'use strict';

const Native = require('./computer-scripts');
const { searchedTargets, ok, warn, fail } = require('./computer-observe');

const POSITIONS = ['left', 'right', 'top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right', 'center', 'full', 'maximize'];
const MAX_PLACEMENTS = 6;

const PLACE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class GobidGroupWindowPlacer {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct MonitorInfo { public int Size; public Rect Monitor; public Rect Work; public uint Flags; }
  public delegate bool MonitorProc(IntPtr monitor, IntPtr dc, ref Rect rect, IntPtr data);
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonitorProc proc, IntPtr data);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out Rect rect, int size);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr window);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
  [DllImport("user32.dll")] public static extern bool RedrawWindow(IntPtr window, IntPtr rect, IntPtr region, uint flags);
  public static List<MonitorInfo> Monitors() {
    List<MonitorInfo> list = new List<MonitorInfo>();
    MonitorProc proc = delegate (IntPtr monitor, IntPtr dc, ref Rect rect, IntPtr data) {
      MonitorInfo info = new MonitorInfo();
      info.Size = Marshal.SizeOf(typeof(MonitorInfo));
      if (GetMonitorInfo(monitor, ref info)) list.Add(info);
      return true;
    };
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, proc, IntPtr.Zero);
    GC.KeepAlive(proc);
    return list;
  }
  public static Rect Frame(IntPtr window) {
    Rect rect;
    if (DwmGetWindowAttribute(window, 9, out rect, Marshal.SizeOf(typeof(Rect))) != 0) GetWindowRect(window, out rect);
    return rect;
  }
  public static Rect Place(IntPtr window, Rect target, bool maximize) {
    for (int restore = 0; restore < 3 && (IsIconic(window) || IsZoomed(window)); restore++) ShowWindow(window, 9);
    for (int pass = 0; pass < 2; pass++) {
      Rect outer; GetWindowRect(window, out outer);
      Rect frame = Frame(window);
      int left = target.Left - (frame.Left - outer.Left);
      int top = target.Top - (frame.Top - outer.Top);
      int width = (target.Right - target.Left) + (frame.Left - outer.Left) + (outer.Right - frame.Right);
      int height = (target.Bottom - target.Top) + (frame.Top - outer.Top) + (outer.Bottom - frame.Bottom);
      SetWindowPos(window, IntPtr.Zero, left, top, width, height, 0x0010 | 0x0040);
    }
    if (maximize) {
      ShowWindow(window, 3);
    } else {
      Rect placed; GetWindowRect(window, out placed);
      SetWindowPos(window, IntPtr.Zero, placed.Left, placed.Top, placed.Right - placed.Left - 1, placed.Bottom - placed.Top, 0x0010 | 0x0004);
      SetWindowPos(window, IntPtr.Zero, placed.Left, placed.Top, placed.Right - placed.Left, placed.Bottom - placed.Top, 0x0010 | 0x0004 | 0x0020);
    }
    RedrawWindow(window, IntPtr.Zero, IntPtr.Zero, 0x0001 | 0x0004 | 0x0080 | 0x0400);
    return Frame(window);
  }
}
'@
$p = [Console]::In.ReadToEnd() | ConvertFrom-Json
[void][GobidGroupWindowPlacer]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))
$ordered = @([GobidGroupWindowPlacer]::Monitors() | Sort-Object @{ Expression = { if ($_.Flags -band 1) { 0 } else { 1 } } }, @{ Expression = { $_.Monitor.Left } }, @{ Expression = { $_.Monitor.Top } })
function Box($r) { [ordered]@{ x = $r.Left; y = $r.Top; width = $r.Right - $r.Left; height = $r.Bottom - $r.Top } }
$results = New-Object System.Collections.ArrayList
foreach ($item in @($p.items)) {
  $window = [IntPtr]::new([long]$item.windowId)
  if (-not [GobidGroupWindowPlacer]::IsWindow($window)) { [void]$results.Add([ordered]@{ windowId = [string]$item.windowId; ok = $false; error = 'Finestra non trovata.' }); continue }
  $index = [int]$item.monitor - 1
  if ($index -lt 0) {
    $frame = [GobidGroupWindowPlacer]::Frame($window)
    $cx = [int](($frame.Left + $frame.Right) / 2); $cy = [int](($frame.Top + $frame.Bottom) / 2)
    $index = 0
    for ($i = 0; $i -lt $ordered.Count; $i++) { $m = $ordered[$i].Monitor; if ($cx -ge $m.Left -and $cx -lt $m.Right -and $cy -ge $m.Top -and $cy -lt $m.Bottom) { $index = $i; break } }
  }
  if ($index -ge $ordered.Count) { [void]$results.Add([ordered]@{ windowId = [string]$item.windowId; ok = $false; error = ('Monitor ' + ($index + 1) + ' inesistente: ci sono ' + $ordered.Count + ' monitor.') }); continue }
  $work = $ordered[$index].Work
  $areaW = $work.Right - $work.Left; $areaH = $work.Bottom - $work.Top
  $hw = [int][Math]::Floor($areaW / 2); $hh = [int][Math]::Floor($areaH / 2)
  $x = $work.Left; $y = $work.Top; $w = $areaW; $h = $areaH; $maximize = $false
  switch ([string]$item.position) {
    'left' { $w = $hw }
    'right' { $x = $work.Left + $hw; $w = $areaW - $hw }
    'top' { $h = $hh }
    'bottom' { $y = $work.Top + $hh; $h = $areaH - $hh }
    'top-left' { $w = $hw; $h = $hh }
    'top-right' { $x = $work.Left + $hw; $w = $areaW - $hw; $h = $hh }
    'bottom-left' { $y = $work.Top + $hh; $w = $hw; $h = $areaH - $hh }
    'bottom-right' { $x = $work.Left + $hw; $y = $work.Top + $hh; $w = $areaW - $hw; $h = $areaH - $hh }
    'center' { $w = [int]($areaW * 0.7); $h = [int]($areaH * 0.8); $x = $work.Left + [int](($areaW - $w) / 2); $y = $work.Top + [int](($areaH - $h) / 2) }
    'maximize' { $maximize = $true }
  }
  $target = New-Object GobidGroupWindowPlacer+Rect
  $target.Left = $x; $target.Top = $y; $target.Right = $x + $w; $target.Bottom = $y + $h
  $actual = [GobidGroupWindowPlacer]::Place($window, $target, $maximize)
  $tolerance = 12
  $placed = $maximize -or ([Math]::Abs($actual.Left - $target.Left) -le $tolerance -and [Math]::Abs($actual.Top - $target.Top) -le $tolerance -and [Math]::Abs($actual.Right - $target.Right) -le $tolerance -and [Math]::Abs($actual.Bottom - $target.Bottom) -le $tolerance)
  [void]$results.Add([ordered]@{ windowId = [string]$item.windowId; ok = [bool]$placed; monitor = $index + 1; position = [string]$item.position; target = (Box $target); actual = (Box $actual) })
}
$screens = @(for ($i = 0; $i -lt $ordered.Count; $i++) { [ordered]@{ monitor = $i + 1; primary = [bool]($ordered[$i].Flags -band 1); bounds = (Box $ordered[$i].Monitor); work = (Box $ordered[$i].Work) } })
[Console]::Out.Write((ConvertTo-Json -InputObject ([ordered]@{ monitors = $screens; results = @($results) }) -Depth 5 -Compress))
`;

const VOLUME_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IGobidGroupEndpointVolume {
  int RegisterControlChangeNotify(); int UnregisterControlChangeNotify(); int GetChannelCount(); int SetMasterVolumeLevel();
  int SetMasterVolumeLevelScalar(float level, Guid context);
  int GetMasterVolumeLevel();
  int GetMasterVolumeLevelScalar(out float level);
  int SetChannelVolumeLevel(); int SetChannelVolumeLevelScalar(); int GetChannelVolumeLevel(); int GetChannelVolumeLevelScalar();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, Guid context);
  int GetMute(out bool mute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IGobidGroupMMDevice { int Activate(ref Guid id, int context, int parameters, out IGobidGroupEndpointVolume endpoint); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IGobidGroupMMDeviceEnumerator { int EnumAudioEndpoints(); int GetDefaultAudioEndpoint(int flow, int role, out IGobidGroupMMDevice device); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class GobidGroupMMDeviceEnumerator { }
public static class GobidGroupAudio {
  static IGobidGroupEndpointVolume Endpoint() {
    IGobidGroupMMDeviceEnumerator enumerator = (IGobidGroupMMDeviceEnumerator)(new GobidGroupMMDeviceEnumerator());
    IGobidGroupMMDevice device;
    Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 1, out device));
    Guid id = typeof(IGobidGroupEndpointVolume).GUID;
    IGobidGroupEndpointVolume endpoint;
    Marshal.ThrowExceptionForHR(device.Activate(ref id, 23, 0, out endpoint));
    return endpoint;
  }
  public static bool GetMute() { bool mute; Marshal.ThrowExceptionForHR(Endpoint().GetMute(out mute)); return mute; }
  public static void SetMute(bool mute) { Marshal.ThrowExceptionForHR(Endpoint().SetMute(mute, Guid.Empty)); }
  public static float GetLevel() { float level; Marshal.ThrowExceptionForHR(Endpoint().GetMasterVolumeLevelScalar(out level)); return level; }
  public static void SetLevel(float level) { Marshal.ThrowExceptionForHR(Endpoint().SetMasterVolumeLevelScalar(Math.Max(0f, Math.Min(1f, level)), Guid.Empty)); }
}
'@
$p = [Console]::In.ReadToEnd() | ConvertFrom-Json
$before = [GobidGroupAudio]::GetMute()
switch ([string]$p.action) {
  'mute' { [GobidGroupAudio]::SetMute($true) }
  'unmute' { [GobidGroupAudio]::SetMute($false) }
  'toggle' { [GobidGroupAudio]::SetMute(-not $before) }
  'set' { [GobidGroupAudio]::SetLevel([float]([double]$p.level / 100)) }
}
[Console]::Out.Write((ConvertTo-Json -InputObject ([ordered]@{ mutedBefore = [bool]$before; muted = [bool][GobidGroupAudio]::GetMute(); level = [int][Math]::Round([GobidGroupAudio]::GetLevel() * 100) }) -Compress))
`;

function monitorNumber(value) {
  if (value === undefined || value === null || value === '') return 0;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.min(16, Math.trunc(value)));
  const text = String(value).trim().toLowerCase();
  if (/^\d+$/.test(text)) return Math.min(16, Number(text));
  if (/^(primary|principale|main|primo|first)$/.test(text)) return 1;
  if (/^(secondary|secondario|second|secondo|other|altro)$/.test(text)) return 2;
  if (/^(third|terzo)$/.test(text)) return 3;
  if (/^(current|corrente|attuale|same)$/.test(text)) return 0;
  return -1;
}

function positionName(value) {
  const text = String(value || 'maximize').trim().toLowerCase().replace(/[\s_]+/g, '-');
  const aliases = { sinistra: 'left', destra: 'right', alto: 'top', basso: 'bottom', centro: 'center', intero: 'full', fill: 'full',
    max: 'maximize', maximized: 'maximize', massimizza: 'maximize', 'left-half': 'left', 'right-half': 'right' };
  const name = aliases[text] || text;
  return POSITIONS.includes(name) ? name : '';
}

function pickWindow(rows, input) {
  const all = Array.isArray(rows) ? rows : [];
  const id = String(input && (input.window_id || input.windowId) || '').trim();
  if (id) return all.find((row) => String(row.windowId) === id) || (/^\d+$/.test(id) ? { windowId: id, title: '', process: '' } : null);
  const app = String(input && input.app || '').trim();
  if (!app) return null;
  const lower = app.toLowerCase().replace(/\.exe$/, '');
  const exact = all.filter((row) => String(row.process || '').toLowerCase().replace(/\.exe$/, '') === lower);
  const pool = exact.length ? exact : searchedTargets(all, app, 8, (row) => [row.process, row.title, row.className]);
  const area = (row) => row.minimized ? 0 : Math.max(0, Number(row.bounds && row.bounds.width) || 0) * Math.max(0, Number(row.bounds && row.bounds.height) || 0);
  return pool.slice().sort((a, b) => Number(Boolean(b.title)) - Number(Boolean(a.title)) || area(b) - area(a))[0] || null;
}

function placementRequests(input) {
  const list = Array.isArray(input && input.windows) && input.windows.length ? input.windows : [input || {}];
  return list.slice(0, MAX_PLACEMENTS).map((entry) => ({
    app: entry && entry.app, window_id: entry && (entry.window_id || entry.windowId),
    monitor: monitorNumber(entry && entry.monitor !== undefined ? entry.monitor : input && input.monitor),
    position: positionName(entry && entry.position !== undefined ? entry.position : input && input.position),
  }));
}

function parseOutput(result) {
  if (!result || result.ok !== true) return { error: String(result && result.error || 'Controllo Windows non riuscito.') };
  try { return { value: JSON.parse(String(result.output || '').trim()) }; } catch (_) { return { error: 'Risposta Windows non interpretabile.' }; }
}

function macroTools(options) {
  const { desktop, authorized, denied, stateEvent } = options;
  const run = typeof options.runPowerShell === 'function' ? options.runPowerShell : Native.runPowerShell;
  const event = typeof stateEvent === 'function' ? stateEvent : () => {};
  return [
    {
      name: 'computer_window_place',
      direct: true,
      description: 'Sposta e dimensiona finestre in una sola chiamata, senza scorciatoie da tastiera: monitor (1 = principale, 2 = secondo, oppure primary/secondary; omesso = quello attuale) e position (left, right, top, bottom, top-left, top-right, bottom-left, bottom-right, center, full, maximize). Per affiancare piu app passa windows, es. [{"app":"Claude","monitor":2,"position":"left"},{"app":"Chrome","monitor":2,"position":"right"}]. Ripristina le finestre minimizzate, gestisce DPI diversi fra monitor e forza il ridisegno. Restituisce i monitor e il rettangolo ottenuto: non serve verificare con screenshot.',
      inputSchema: {
        type: 'object',
        properties: {
          app: { type: 'string', description: 'Nome app, processo o titolo (es. Claude, chrome).' },
          window_id: { type: 'string', description: 'window_id da computer_processes, alternativo ad app.' },
          monitor: { type: ['number', 'string'], description: '1, 2, ... oppure primary, secondary, current.' },
          position: { type: 'string', enum: POSITIONS },
          windows: {
            type: 'array', maxItems: MAX_PLACEMENTS, description: 'Piu finestre insieme, ognuna con app o window_id, monitor e position.',
            items: { type: 'object', properties: { app: { type: 'string' }, window_id: { type: 'string' }, monitor: { type: ['number', 'string'] }, position: { type: 'string', enum: POSITIONS } } },
          },
        },
      },
      handler: async (input, ctx) => {
        const requests = placementRequests(input);
        const invalid = requests.find((row) => !row.app && !row.window_id || !row.position || row.monitor < 0);
        if (invalid) {
          return JSON.stringify(fail('BAD_INPUT', 'Ogni finestra richiede app o window_id, un monitor valido e una position fra: ' + POSITIONS.join(', ') + '.',
            ['computer_window_place con windows [{app, monitor, position}]']));
        }
        const allowed = await authorized(ctx, 'Sposta e ridimensiona finestre sul computer');
        if (!allowed) return JSON.stringify(denied('Spostamento di finestre'));
        desktop.invalidate();
        const rows = await desktop.windowsNow();
        const missing = [];
        const items = [];
        for (const request of requests) {
          const row = pickWindow(rows, request);
          if (!row) missing.push(request.app || request.window_id);
          else items.push({ windowId: String(row.windowId), monitor: request.monitor, position: request.position, title: row.title || '', process: row.process || '' });
        }
        if (missing.length) {
          return JSON.stringify(fail('NOT_FOUND', 'Nessuna finestra trovata per: ' + missing.join(', ') + '.',
            ['computer_processes per vedere le finestre aperte', 'computer_launch se l app non e avviata']));
        }
        event({ type: 'window_place', phase: 'start', items });
        const read = parseOutput(await run(PLACE_SCRIPT, { input: JSON.stringify({ items }), timeoutMs: 15000 }));
        desktop.invalidate();
        if (read.error) return JSON.stringify(fail('NATIVE_ERROR', read.error));
        const results = (Array.isArray(read.value && read.value.results) ? read.value.results : []).map((row, index) => ({
          ...row, app: items[index] && (items[index].process || items[index].title), title: items[index] && items[index].title,
        }));
        event({ type: 'window_place', phase: 'complete', results });
        const placed = results.filter((row) => row.ok);
        const payload = { monitors: read.value.monitors || [], results };
        const summary = results.map((row) => `${row.app || row.windowId}: ${row.ok ? `monitor ${row.monitor} ${row.position}` : (row.error || 'posizione non ottenuta')}`).join('; ');
        return JSON.stringify(placed.length === results.length
          ? ok(summary, payload)
          : warn(summary, payload, ['Controlla actual rispetto a target: alcune app impongono dimensioni minime']));
      },
    },
    {
      name: 'computer_volume',
      direct: true,
      description: 'Legge o imposta il volume di Windows direttamente, senza aprire menu ne premere tasti: action get (stato attuale), mute, unmute, toggle, set con level 0-100. Restituisce muted e level verificati dopo l azione.',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['get', 'mute', 'unmute', 'toggle', 'set'] },
          level: { type: 'number', description: 'Livello 0-100 per action set.' },
        },
      },
      handler: async (input, ctx) => {
        const action = String(input && input.action || 'get').trim().toLowerCase();
        if (!['get', 'mute', 'unmute', 'toggle', 'set'].includes(action)) return JSON.stringify(fail('BAD_INPUT', 'action deve essere get, mute, unmute, toggle o set.'));
        const level = Number(input && input.level);
        if (action === 'set' && !(Number.isFinite(level) && level >= 0 && level <= 100)) return JSON.stringify(fail('BAD_INPUT', 'set richiede level fra 0 e 100.'));
        const allowed = await authorized(ctx, action === 'get' ? 'Legge il volume del computer' : 'Cambia il volume del computer');
        if (!allowed) return JSON.stringify(denied('Controllo del volume'));
        const read = parseOutput(await run(VOLUME_SCRIPT, { input: JSON.stringify({ action, level }), timeoutMs: 10000 }));
        if (read.error) return JSON.stringify(fail('NATIVE_ERROR', read.error, ['computer_processes con query "Impostazioni rapide" come alternativa visiva']));
        const state = read.value || {};
        event({ type: 'volume', action, muted: state.muted, level: state.level });
        return JSON.stringify(ok(`Volume ${state.muted ? 'spento (muto)' : 'acceso'}, livello ${state.level}%.`, { action, muted: Boolean(state.muted), mutedBefore: Boolean(state.mutedBefore), level: state.level }));
      },
    },
  ];
}

module.exports = { POSITIONS, PLACE_SCRIPT, VOLUME_SCRIPT, monitorNumber, positionName, pickWindow, placementRequests, macroTools };
