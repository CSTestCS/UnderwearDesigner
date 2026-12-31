const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  savePng: (name, data) => ipcRenderer.invoke('save-png', { name, data }),
  // user libraries ('prints' | 'swatches'): PNGs copied into the app's data folder
  listAssets: (kind) => ipcRenderer.invoke('list-assets', kind),
  addAssets: (kind) => ipcRenderer.invoke('add-assets', kind),
  openAssetFolder: (kind) => ipcRenderer.invoke('open-asset-folder', kind),
});
