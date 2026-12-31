const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  savePng: (name, data) => ipcRenderer.invoke('save-png', { name, data }),
});
