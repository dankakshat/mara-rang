import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('maraRangDesktop', {
  isElectron: true,
  platform: process.platform,
  apiBaseUrl: 'http://127.0.0.1:5180',
  openVideoDialog: () => ipcRenderer.invoke('dialog:openVideo'),
  openLutDialog: () => ipcRenderer.invoke('dialog:openLut'),
  saveExportDialog: (defaultName: string) => ipcRenderer.invoke('dialog:saveExport', defaultName),
  windowMinimize: () => ipcRenderer.send('window:minimize'),
  windowMaximize: () => ipcRenderer.send('window:maximize'),
  windowClose: () => ipcRenderer.send('window:close'),
});
