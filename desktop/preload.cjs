// eslint-disable-next-line @typescript-eslint/no-require-imports -- sandboxed preloads use CommonJS
const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("openDroppedDesign", file =>
  ipcRenderer.invoke("open-dropped-design", webUtils.getPathForFile(file))
);
