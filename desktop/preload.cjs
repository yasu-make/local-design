// eslint-disable-next-line @typescript-eslint/no-require-imports -- sandboxed preloads use CommonJS
const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("openDroppedDesign", file =>
  ipcRenderer.invoke("open-dropped-design", webUtils.getPathForFile(file))
);

contextBridge.exposeInMainWorld("desktop", {
  listen(open, close) {
    const onOpen = (_event, file) => open(file);
    const onClose = () => close();
    ipcRenderer.on("open-file", onOpen);
    ipcRenderer.on("close-tab", onClose);
    void ipcRenderer.invoke("tabs-ready");
    return () => {
      ipcRenderer.off("open-file", onOpen);
      ipcRenderer.off("close-tab", onClose);
    };
  },
  close: () => ipcRenderer.invoke("close-window"),
  detach: data => ipcRenderer.invoke("detach", data),
  take: id => ipcRenderer.invoke("take", id),
  acknowledge: id => ipcRenderer.invoke("acknowledge", id),
});
