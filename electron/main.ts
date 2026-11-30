import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import path from 'node:path';
import http from 'node:http';
import { startServer } from '../server/index.ts';

let mainWindow: BrowserWindow | null = null;
let serverInstance: http.Server | null = null;

async function isPortAlive(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(800, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function createWindow() {
  const apiAlive = await isPortAlive(5180);
  if (!apiAlive) {
    serverInstance = await startServer(5180);
  }

  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    frame: false,
    backgroundColor: '#09090d',
    title: 'Mara Rang — AI Color Grading Studio',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devAlive = await isPortAlive(5179);
  if (devAlive) {
    await mainWindow.loadURL('http://127.0.0.1:5179');
  } else {
    const distHtml = path.resolve(__dirname, '..', 'dist', 'index.html');
    await mainWindow.loadFile(distHtml);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('dialog:openVideo', async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Import Video for Color Grading',
    properties: ['openFile'],
    filters: [
      { name: 'Video Files', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'mxf', 'm4v'] },
    ],
  });
  return res.canceled ? null : res.filePaths[0] ?? null;
});

ipcMain.handle('dialog:openLut', async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Import .cube 3D LUT',
    properties: ['openFile'],
    filters: [{ name: '3D LUT Files', extensions: ['cube'] }],
  });
  return res.canceled ? null : res.filePaths[0] ?? null;
});

ipcMain.handle('dialog:saveExport', async (_ev, defaultName: string) => {
  if (!mainWindow) return null;
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Export Graded Master Video',
    defaultPath: defaultName,
    filters: [
      { name: 'MP4 Video', extensions: ['mp4'] },
      { name: 'QuickTime ProRes', extensions: ['mov'] },
    ],
  });
  return res.canceled ? null : res.filePath ?? null;
});

ipcMain.on('window:minimize', () => mainWindow?.minimize());
ipcMain.on('window:maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on('window:close', () => mainWindow?.close());

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  serverInstance?.close();
  if (process.platform !== 'darwin') app.quit();
});
