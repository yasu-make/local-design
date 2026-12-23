import { app, BrowserWindow, dialog, Menu, session } from "electron";
import { existsSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import path from "node:path";
import express from "express";
import { createLocalApp, createServerToken } from "../dist/server/app.js";
import { serveClient } from "../dist/server/client.js";

const pending = [];
let ready = false;
let japanese = false;
app.on("open-file", (event, file) => {
  event.preventDefault();
  if (!file.endsWith(".design.json")) return;
  if (ready) launch(file);
  else pending.push(file);
});

function nativeDialog(parent) {
  return async ({ kind, prompt, defaultName, defaultDirectory }) => {
    const options = { title: prompt, defaultPath: defaultDirectory };
    let file;
    if (kind === "save-file") {
      options.defaultPath = path.join(defaultDirectory || "", path.basename(defaultName || "export.png"));
      file = (await dialog.showSaveDialog(parent, options)).filePath;
    } else {
      options.properties = [kind === "open-file" ? "openFile" : "openDirectory"];
      if (kind === "open-file") options.filters = [{ name: "Design (.design.json)", extensions: ["json"] }];
      file = (await dialog.showOpenDialog(parent, options)).filePaths[0];
    }
    return file ? { status: "ok", path: file, existed: existsSync(file) } : { status: "cancel" };
  };
}

async function openWindow(file) {
  const workspaceRoot = file ? path.dirname(file) : path.join(app.getPath("documents"), "Local Design");
  if (!file) mkdirSync(workspaceRoot, { recursive: true });
  // Only this window's ephemeral session can fetch the token-bearing editor page.
  const secret = createServerToken();
  const isolated = session.fromPartition("editor-" + createServerToken());
  isolated.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  const win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 980, minHeight: 600,
    title: "Local Design", backgroundColor: "#111113", show: false,
    autoHideMenuBar: true,
    icon: app.isPackaged && process.platform === "linux" ? path.join(app.getAppPath(), "desktop/icon.png") : undefined,
    webPreferences: { session: isolated, preload: path.join(import.meta.dirname, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const config = {
    token: createServerToken(), host: "127.0.0.1", port: 0, workspaceRoot,
    dialogRunner: nativeDialog(win), dialogSupport: { saveFile: true, folder: true },
  };
  const router = express();
  router.use((req, res, next) => {
    if (req.get("X-Desktop-Session") !== secret) return res.sendStatus(403);
    next();
  });
  const editor = createLocalApp(config);
  serveClient(editor, config);
  router.use(editor);
  const server = createServer(router);
  win.on("closed", () => {
    server.close();
    server.closeAllConnections();
    isolated.webRequest.onBeforeSendHeaders(null);
  });
  try {
    server.listen(0, config.host);
    await once(server, "listening");
    config.port = server.address().port;
    const url = new URL(`http://${config.host}:${config.port}/`);
    url.searchParams.set("lang", japanese ? "ja" : "en");
    if (file) url.searchParams.set("file", file);
    isolated.webRequest.onBeforeSendHeaders((details, done) => {
      if (new URL(details.url).origin === url.origin) details.requestHeaders["X-Desktop-Session"] = secret;
      done({ requestHeaders: details.requestHeaders });
    });
    win.webContents.ipc.handle("open-dropped-design", (event, picked) => {
      if (event.senderFrame !== win.webContents.mainFrame || new URL(event.senderFrame.url).origin !== url.origin) {
        throw new Error("Invalid sender");
      }
      return config.documents.openPicked(picked);
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", event => event.preventDefault());
    win.webContents.on("will-prevent-unload", event => {
      const choice = dialog.showMessageBoxSync(win, {
        type: "warning",
        message: japanese ? "保存せずに閉じますか？" : "Close without saving?",
        detail: japanese ? "未保存の変更は失われます。" : "Unsaved changes will be lost.",
        buttons: japanese ? ["編集を続ける", "変更を破棄"] : ["Keep editing", "Discard changes"], defaultId: 0, cancelId: 0,
      });
      if (choice === 1) event.preventDefault();
    });
    await win.loadURL(url.href);
    win.show();
  } catch (error) {
    win.destroy();
    throw error;
  }
}

function launch(file) {
  openWindow(file).catch(error => {
    dialog.showErrorBox("Local Design", error.message);
    if (!BrowserWindow.getAllWindows().length) app.quit();
  });
}

app.whenReady().then(() => {
  japanese = app.getPreferredSystemLanguages()[0]?.startsWith("ja") ?? false;
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
    { label: japanese ? "ファイル" : "File", submenu: [
      { label: japanese ? "新規ウインドウ" : "New Window", accelerator: "CmdOrCtrl+Shift+N", click: () => launch() },
      { role: "close" }, ...(process.platform === "darwin" ? [] : [{ role: "quit" }]),
    ] },
    { role: "editMenu" }, { role: "windowMenu" },
  ]));
  ready = true;
  const files = new Set([...pending, ...process.argv.slice(1).filter(arg => arg.endsWith(".design.json"))]);
  if (!files.size) launch();
  for (const file of files) launch(path.resolve(file));
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) launch(); });
});
app.on("window-all-closed", () => app.quit());
