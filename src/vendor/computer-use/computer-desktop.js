'use strict';


const crypto = require('crypto');
const { integer, cleanWindow, cleanProcess } = require('./computer-observe');

const KNOWN_APPLICATIONS = Object.freeze({
  claude: 'Claude Desktop', code: 'Visual Studio Code', chrome: 'Google Chrome',
  msedge: 'Microsoft Edge', firefox: 'Firefox', slack: 'Slack', teams: 'Microsoft Teams',
  notion: 'Notion', discord: 'Discord', spotify: 'Spotify', explorer: 'Esplora file',
});

function applicationName(process, windows) {
  const normalized = String(process || '').trim().toLocaleLowerCase();
  if (KNOWN_APPLICATIONS[normalized]) return KNOWN_APPLICATIONS[normalized];
  const titled = (Array.isArray(windows) ? windows : []).find((row) => row.visible && row.title)
    || (Array.isArray(windows) ? windows : []).find((row) => row.title);
  if (titled && titled.title) return titled.title.slice(0, 120);
  const raw = String(process || 'Applicazione').replace(/[-_]+/g, ' ').trim();
  return raw ? raw.charAt(0).toLocaleUpperCase() + raw.slice(1) : 'Applicazione';
}

function safeIconDataUrl(value) {
  const icon = String(value || '');
  return icon.length <= 32768 && /^data:image\/png;base64,[a-z0-9+/=]+$/i.test(icon) ? icon : '';
}

function publicProcess(value) {
  const { _executablePath, ...safe } = value && typeof value === 'object' ? value : {};
  return safe;
}

function publicApplication(value) {
  const { icon, _iconProcess, ...safe } = value && typeof value === 'object' ? value : {};
  return safe;
}

function uiApplication(value) {
  const { _iconProcess, ...safe } = value && typeof value === 'object' ? value : {};
  return safe;
}

function publicTarget(value) {
  const { icon, _iconProcess, ...safe } = value && typeof value === 'object' ? value : {};
  return Object.keys(safe).length ? safe : null;
}

function mergeProcessWindows(windows, processes) {
  const byId = new Map((Array.isArray(windows) ? windows : []).map((row) => [row.windowId, row]));
  for (const process of Array.isArray(processes) ? processes : []) {
    if (!process.windowId || !process.bounds || byId.has(process.windowId)) continue;
    const row = cleanWindow({
      windowId: process.windowId,
      processId: process.processId,
      process: process.process,
      title: process.title || process.process,
      bounds: process.bounds,
      visible: process.visible,
      minimized: process.minimized,
    });
    if (row) byId.set(row.windowId, row);
  }
  return [...byId.values()].sort((a, b) => Number(!!b.foreground) - Number(!!a.foreground)
    || Number(b.visible) - Number(a.visible)
    || Number(a.minimized) - Number(b.minimized)
    || a.process.localeCompare(b.process) || a.title.localeCompare(b.title)).slice(0, 240);
}

function createDesktopInventory({ listWindows, listProcesses, resolveProcessIcon, cacheMs = 2500 } = {}) {
  let cache = null;
  const iconCache = new Map();

  const windowsNow = async () => {
    let rows = [];
    try { rows = await listWindows(); } catch (_) { rows = []; }
    return (Array.isArray(rows) ? rows : []).map(cleanWindow).filter(Boolean).slice(0, 240);
  };

  const processesNow = async (windows) => {
    let rows = [];
    try { rows = listProcesses ? await listProcesses() : windows; } catch (_) { rows = []; }
    const byId = new Map();
    for (const raw of Array.isArray(rows) ? rows : []) {
      const row = cleanProcess(raw);
      if (row) byId.set(row.processId, row);
    }
    for (const win of Array.isArray(windows) ? windows : []) {
      const previous = byId.get(win.processId);
      byId.set(win.processId, {
        processId: win.processId,
        process: win.process || previous && previous.process || 'processo',
        title: win.title || previous && previous.title || '',
        windowId: win.windowId,
        hasWindow: true,
        bounds: win.bounds,
        visible: win.visible,
        minimized: win.minimized,
        responding: previous ? previous.responding : true,
        _executablePath: previous ? previous._executablePath : '',
      });
    }
    return [...byId.values()].sort((a, b) => Number(b.hasWindow) - Number(a.hasWindow)
      || Number(b.visible) - Number(a.visible)
      || a.process.localeCompare(b.process) || a.processId - b.processId).slice(0, 512);
  };

  const applicationsNow = async (processes, windows) => {
    const groups = new Map();
    for (const process of Array.isArray(processes) ? processes : []) {
      const key = String(process.process || '').trim().toLocaleLowerCase();
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, { process: process.process, processes: [], windows: [] });
      groups.get(key).processes.push(process);
    }
    for (const win of Array.isArray(windows) ? windows : []) {
      const key = String(win.process || '').trim().toLocaleLowerCase();
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, { process: win.process, processes: [], windows: [] });
      groups.get(key).windows.push(win);
    }
    const applications = [...groups.entries()].map(([key, group]) => {
      const processIds = [...new Set(group.processes.map((row) => row.processId)
        .concat(group.windows.map((row) => row.processId)).filter(Boolean))];
      const windowIds = [...new Set(group.windows.map((row) => row.windowId).filter(Boolean))];
      const titles = [...new Set(group.windows.map((row) => row.title).filter(Boolean))].slice(0, 8);
      return {
        applicationId: 'app-' + crypto.createHash('sha256').update(key).digest('hex').slice(0, 10),
        name: applicationName(group.process, group.windows),
        process: group.process,
        processIds,
        instanceCount: processIds.length,
        windowIds,
        windowCount: windowIds.length,
        titles,
        controllable: windowIds.length > 0,
        visible: group.windows.some((row) => row.visible),
        minimized: group.windows.some((row) => row.minimized),
        _iconProcess: group.processes.find((row) => row.hasWindow) || group.processes[0] || null,
      };
    }).sort((a, b) => Number(b.controllable) - Number(a.controllable)
      || Number(b.visible) - Number(a.visible)
      || a.name.localeCompare(b.name)).slice(0, 240);
    return applications;
  };

  const hydrateApplicationIcons = async (rows) => {
    if (!resolveProcessIcon) return rows;
    await Promise.all((Array.isArray(rows) ? rows : []).map(async (application) => {
      if (!application || application.icon || !application._iconProcess) return;
      const process = application._iconProcess;
      const key = String(process._executablePath || process.process || process.processId || '').toLocaleLowerCase();
      if (key && iconCache.has(key)) {
        application.icon = iconCache.get(key);
        return;
      }
      let icon = '';
      try { icon = safeIconDataUrl(await resolveProcessIcon(process)); } catch (_) { icon = ''; }
      application.icon = icon;
      if (key) iconCache.set(key, icon);
    }));
    return rows;
  };

  const targetsNow = async (progress) => {
    if (cache && Date.now() - cache.capturedAt < integer(cacheMs, 0, 60000, 2500)) {
      if (typeof progress === 'function') progress({ phase: 'windows', windows: cache.value.windows });
      return cache.value;
    }
    const enumerated = await windowsNow();
    if (typeof progress === 'function') progress({ phase: 'windows', windows: enumerated });
    const processes = await processesNow(enumerated);
    const windows = mergeProcessWindows(enumerated, processes);
    const applications = await applicationsNow(processes, windows);
    const value = { applications, processes: processes.map(publicProcess), windows };
    cache = { capturedAt: Date.now(), value };
    return value;
  };

  return {
    windowsNow,
    targetsNow,
    hydrateApplicationIcons,
    invalidate: () => { cache = null; },
  };
}

module.exports = {
  KNOWN_APPLICATIONS,
  applicationName,
  safeIconDataUrl,
  publicProcess,
  publicApplication,
  uiApplication,
  publicTarget,
  mergeProcessWindows,
  createDesktopInventory,
};
