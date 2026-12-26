// eslint-disable-next-line @typescript-eslint/no-require-imports -- sandboxed preloads use CommonJS
const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("openDroppedDesign", file =>
  ipcRenderer.invoke("open-dropped-design", webUtils.getPathForFile(file))
);

let unsubscribe;
contextBridge.exposeInMainWorld("desktop", {
  listen(open, close) {
    if (typeof open !== "function" || typeof close !== "function") throw new Error("Invalid listeners");
    unsubscribe?.();
    const onOpen = (_event, file) => open(file);
    const onClose = () => close();
    ipcRenderer.on("open-file", onOpen);
    ipcRenderer.on("close-tab", onClose);
    void ipcRenderer.invoke("tabs-ready");
    const dispose = () => {
      ipcRenderer.off("open-file", onOpen);
      ipcRenderer.off("close-tab", onClose);
      if (unsubscribe === dispose) unsubscribe = undefined;
    };
    unsubscribe = dispose;
    return dispose;
  },
  close: () => ipcRenderer.invoke("close-window"),
  detach(json) {
    if (typeof json !== "string" || json.length > 32 * 1024 * 1024) throw new Error("Invalid handoff");
    return ipcRenderer.invoke("detach", json);
  },
  take: () => ipcRenderer.invoke("take"),
  acknowledge(id) {
    if (typeof id !== "string" || id.length !== 36) throw new Error("Invalid receipt");
    return ipcRenderer.invoke("acknowledge", id);
  },
});
