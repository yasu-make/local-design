import { app, BrowserWindow, dialog, Menu, session } from "electron";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import path from "node:path";
import express from "express";
import { createLocalApp, createServerToken } from "../dist/server/app.js";
import { serveClient } from "../dist/server/client.js";
import { handoffSchema, HANDOFF_TTL } from "../dist/core/handoff.js";

const pending = [];
const windows = new Map();
let lastFocused;
function front() {
  return BrowserWindow.getFocusedWindow() ?? lastFocused ?? [...windows.keys()].at(-1);
}
function argumentsFiles(args, cwd) {
  return args.slice(1).filter(arg => arg.endsWith(".design.json") && !arg.startsWith("-")).map(arg => path.resolve(cwd, arg));
}
if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", (_event, args, cwd) => {
  const files = argumentsFiles(args, cwd);
  if (!ready) pending.push(...files);
  else if (files.length) files.forEach(openFile);
  else front()?.focus();
});
let ready = false;
let japanese = false;
app.on("open-file", (event, file) => {
  event.preventDefault();
  if (!file.endsWith(".design.json")) return;
  if (ready) openFile(file);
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

async function openWindow(file, transfer) {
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
  const queue = [];
  let listening = false;
  let opening = Promise.resolve();
  function deliver() {
    if (!listening || win.isDestroyed()) return;
    for (const item of queue.splice(0)) win.webContents.send("open-file", item);
  }
  windows.set(win, picked => {
    opening = opening.then(async () => {
      queue.push(await config.documents.openPicked(picked));
      deliver();
    }).catch(error => dialog.showErrorBox("Local Design", error.message));
  });
  win.on("focus", () => { lastFocused = win; });
  win.on("closed", () => {
    windows.delete(win);
    if (lastFocused === win) lastFocused = undefined;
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
    if (file) url.searchParams.set("file", (await config.documents.openPicked(file)).path);
    isolated.webRequest.onBeforeSendHeaders((details, done) => {
      if (new URL(details.url).origin === url.origin) details.requestHeaders["X-Desktop-Session"] = secret;
      done({ requestHeaders: details.requestHeaders });
    });
    function handle(channel, count, handler) {
      win.webContents.ipc.handle(channel, (event, ...args) => {
        if (!event.senderFrame || event.senderFrame !== win.webContents.mainFrame ||
            new URL(event.senderFrame.url).origin !== url.origin || args.length !== count) {
          throw new Error("Invalid request");
        }
        return handler(...args);
      });
    }
    handle("tabs-ready", 0, () => { listening = true; deliver(); });
    handle("close-window", 0, () => win.close());
    handle("open-dropped-design", 1, picked => {
      if (typeof picked !== "string" || path.resolve(picked) !== picked) throw new Error("Invalid path");
      return config.documents.openPicked(picked);
    });
    handle("detach", 1, async payload => {
      const data = handoffSchema.parse(payload);
      const target = data.filePath;
      if (target && (path.resolve(target) !== target || realpathSync.native(target) !== target ||
          !config.documents.isAllowed(target))) throw new Error("Invalid path");
      return openWindow(undefined, data);
    });
    // The receiving window alone can consume this capability. Keep only its receipt after take.
    let receipt;
    if (transfer) {
      const id = randomUUID();
      url.searchParams.set("handoff", id);
      if (transfer.filePath) {
        const admitted = await config.documents.openPicked(transfer.filePath);
        if (admitted.path !== transfer.filePath) throw new Error("Invalid path");
        url.searchParams.set("file", admitted.path);
      }
      receipt = new Promise(resolve => {
        let expired = false;
        const finish = success => {
          expired = true;
          transfer = undefined;
          clearTimeout(timer);
          win.off("closed", cancel);
          resolve(success);
        };
        const cancel = () => finish(false);
        const timer = setTimeout(() => {
          cancel();
          if (!win.isDestroyed()) win.destroy();
        }, HANDOFF_TTL);
        win.once("closed", cancel);
        handle("take", 1, key => {
          if (key !== id || !transfer) throw new Error("Invalid handoff");
          const data = transfer;
          transfer = undefined;
          return data;
        });
        handle("acknowledge", 1, key => {
          if (expired || key !== id || transfer) throw new Error("Invalid handoff");
          finish(true);
        });
      });
    }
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
    if (receipt && !await receipt) return false;
    win.show();
    return true;
  } catch (error) {
    if (!win.isDestroyed()) win.destroy();
    throw error;
  }
}

function openFile(file) {
  const win = front();
  if (!win) return launch(file);
  windows.get(win)(file);
  if (win.isMinimized()) win.restore();
  win.focus();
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
      { label: japanese ? "閉じる" : "Close", accelerator: "CmdOrCtrl+W",
        click: () => front()?.webContents.send("close-tab") }, ...(process.platform === "darwin" ? [] : [{ role: "quit" }]),
    ] },
    { role: "editMenu" }, { role: "windowMenu" },
  ]));
  ready = true;
  const files = new Set([...pending, ...argumentsFiles(process.argv, process.cwd())]);
  if (!files.size) launch();
  for (const file of files) openFile(file);
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) launch(); });
});
app.on("window-all-closed", () => app.quit());
