const { app, BrowserWindow, ipcMain, dialog, protocol, net, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const fsSync = require('fs');

// small persistent settings (remembers the last export folder)
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function readSettings() {
  try { return JSON.parse(fsSync.readFileSync(settingsFile(), 'utf8')); } catch { return {}; }
}
function writeSettings(patch) {
  const s = { ...readSettings(), ...patch };
  try {
    fsSync.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fsSync.writeFileSync(settingsFile(), JSON.stringify(s, null, 1));
  } catch (e) { console.error('settings', e); }
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

function createWindow() {
  const win = new BrowserWindow({
    width: 1600,
    height: 960,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#15171c',
    title: 'Underwear Designer',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadURL('app://local/app/index.html');
}

app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    const url = new URL(req.url);
    const file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
    if (!file.startsWith(ROOT)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });

  ipcMain.handle('save-png', async (event, { name, data }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    let dir = readSettings().lastExportDir;
    if (!dir || !fsSync.existsSync(dir)) dir = app.getPath('pictures');
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Export underwear texture',
      defaultPath: path.join(dir, name),
      filters: [{ name: 'PNG image', extensions: ['png'] }],
    });
    if (canceled || !filePath) return { saved: false };
    await fs.writeFile(filePath, Buffer.from(data));
    writeSettings({ lastExportDir: path.dirname(filePath) });
    return { saved: true, filePath };
  });

  // ---- user print / swatch libraries
  const KINDS = new Set(['prints', 'swatches', 'decals']);
  const libDir = async (kind) => {
    if (!KINDS.has(kind)) throw new Error('bad kind');
    const dir = path.join(app.getPath('userData'), kind);
    await fs.mkdir(dir, { recursive: true });
    return dir;
  };
  const readLib = async (kind) => {
    const dir = await libDir(kind);
    const files = (await fs.readdir(dir)).filter((f) => f.toLowerCase().endsWith('.png')).sort();
    const out = [];
    for (const f of files) out.push({ file: f, data: (await fs.readFile(path.join(dir, f))).buffer });
    return out;
  };
  ipcMain.handle('list-assets', (e, kind) => readLib(kind));
  ipcMain.handle('add-assets', async (event, kind) => {
    const dir = await libDir(kind);
    const win = BrowserWindow.fromWebContents(event.sender);
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: kind === 'prints' ? 'Add print textures' : kind === 'decals' ? 'Add decals' : 'Add palette swatches',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'PNG image', extensions: ['png'] }],
    });
    if (canceled) return [];
    for (const f of filePaths) await fs.copyFile(f, path.join(dir, path.basename(f)));
    return readLib(kind);
  });
  ipcMain.handle('open-asset-folder', async (e, kind) => shell.openPath(await libDir(kind)));

  Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
