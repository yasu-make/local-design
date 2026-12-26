import { app, BrowserWindow, dialog, Menu, session } from "electron";
import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import path from "node:path";
import express from "express";
import { createLocalApp, createServerToken } from "../dist/server/app.js";
import { serveClient } from "../dist/server/client.js";
import { parseHandoff, validFilePath, HANDOFF_TTL, MAX_HANDOFF_BYTES } from "../dist/core/handoff.js";

const pending = [];
let ready = false;
let japanese = false;
const windows = new Map();
let lastFocused;
function front() {
  return BrowserWindow.getFocusedWindow() ?? lastFocused ?? [...windows.keys()].at(-1);
}
function pickedPath(file) {
  return validFilePath(file) && path.isAbsolute(file) && path.resolve(file) === file;
}
function openPicked(documents, file) {
  if (!pickedPath(file) || statSync(file).size > MAX_HANDOFF_BYTES) throw new Error("Invalid design file");
  return documents.openPicked(file);
}
function argumentFiles(args, cwd) {
  return args.slice(1).filter(arg => validFilePath(arg) && !arg.startsWith("-"))
    .map(arg => path.resolve(cwd, arg)).filter(pickedPath);
}
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
app.on("second-instance", (_event, args, cwd) => {
  const files = argumentFiles(args, cwd);
  if (!ready) pending.push(...files);
  else if (files.length) files.forEach(openFile);
  else front()?.focus();
});
app.on("open-file", (event, file) => {
  event.preventDefault();
  if (!pickedPath(file)) return;
  if (ready) openFile(file);
  else pending.push(file);
});

function nativeDialog(parent, directory) {
  return async ({ kind, prompt, defaultName, defaultDirectory = directory }) => {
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
  const directory = file ? path.dirname(file) : path.join(app.getPath("documents"), "Local Design");
  if (!file) mkdirSync(directory, { recursive: true });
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
    token: createServerToken(), host: "127.0.0.1", port: 0, workspaceRoot: null,
    dialogRunner: nativeDialog(win, directory), dialogSupport: { saveFile: true, folder: true },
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
  const { promise: listening, resolve: start } = Promise.withResolvers();
  let opening = listening;
  windows.set(win, picked => {
    opening = opening.then(async () => {
      if (win.isDestroyed()) return;
      const result = await openPicked(config.documents, picked);
      if (!win.isDestroyed()) win.webContents.send("open-file", result);
    }).catch(error => dialog.showErrorBox("Local Design", error.message));
  });
  win.on("focus", () => { lastFocused = win; });
  win.on("closed", () => {
    start();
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
    if (file) url.searchParams.set("file", (await openPicked(config.documents, file)).path);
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
    handle("tabs-ready", 0, start);
    handle("close-window", 0, () => win.close());
    handle("open-dropped-design", 1, picked => openPicked(config.documents, picked));
    let detaching = false;
    handle("detach", 1, async json => {
      if (detaching) return false;
      let target;
      try {
        target = parseHandoff(json).filePath;
      } catch {
        throw new Error("Invalid handoff");
      }
      if (target && (!pickedPath(target) || !config.documents.isAllowed(target) ||
          realpathSync.native(target) !== target)) throw new Error("Invalid path");
      detaching = true;
      try {
        return await openWindow(undefined, { json, target, source: config.documents });
      } finally {
        detaching = false;
      }
    });
    let receipt;
    if (transfer) {
      url.hash = "handoff";
      if (transfer.target) config.documents.admitTransfer(transfer.source, transfer.target);
      receipt = receiveTransfer(win, handle, transfer.json);
      transfer = undefined;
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
    if (receipt && !(await receipt)) return false;
    win.show();
    return true;
  } catch (error) {
    if (!win.isDestroyed()) win.destroy();
    throw error;
  }
}

// Only the destination main frame can take the payload. Its receipt never enters a URL.
function receiveTransfer(win, handle, payload) {
  const id = randomUUID();
  const expires = Date.now() + HANDOFF_TTL;
  return new Promise(resolve => {
    let done = false;
    function finish(success) {
      done = true;
      payload = undefined;
      clearTimeout(timer);
      win.off("closed", cancel);
      resolve(success);
    }
    const cancel = () => finish(false);
    const timer = setTimeout(() => {
      cancel();
      if (!win.isDestroyed()) win.destroy();
    }, HANDOFF_TTL);
    win.once("closed", cancel);
    handle("take", 0, () => {
      if (!payload || Date.now() >= expires) throw new Error("Invalid handoff");
      const json = payload;
      payload = undefined;
      return { id, json };
    });
    handle("acknowledge", 1, key => {
      if (done || key !== id || payload || Date.now() >= expires) throw new Error("Invalid handoff");
      finish(true);
    });
  });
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

if (primary) app.whenReady().then(() => {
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
  const files = new Set([...pending.splice(0), ...argumentFiles(process.argv, process.cwd())]);
  if (!files.size) launch();
  for (const file of files) openFile(file);
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) launch(); });
});
app.on("window-all-closed", () => app.quit());
