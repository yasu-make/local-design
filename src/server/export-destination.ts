import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, lstatSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { resolveRealPath } from "../core/paths.js";

const execFileAsync = promisify(execFile);

export type NativeDialogKind = "save-file" | "open-file" | "choose-folder";

export interface NativeDialogRequest {
  kind: NativeDialogKind;
  defaultName?: string;
  defaultDirectory?: string;
  prompt?: string;
  extension?: string;
}

export interface NativeDialogSupport {
  saveFile: boolean;
  openFile: boolean;
  folder: boolean;
}

export type NativeDialogResult =
  | { status: "ok"; path: string; existed: boolean }
  | { status: "cancel" }
  | { status: "unsupported" };

export type NativeDialogRunner = (request: NativeDialogRequest) => Promise<NativeDialogResult>;

export interface ExportDestination {
  handle: string;
  kind: "file" | "directory";
  path: string;
  overwriteConfirmed: boolean;
}

export class ExportHandleError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ExportHandleError";
    this.status = status;
  }
}

function appleScriptString(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function existingDirectory(dir?: string): string | undefined {
  if (!dir) return undefined;
  try {
    const resolved = resolveRealPath(dir);
    return lstatSync(resolved).isDirectory() ? resolved : path.dirname(resolved);
  } catch {
    return undefined;
  }
}

function nativeChosenResult(chosen: string): NativeDialogResult {
  const trimmed = chosen.replace(/\/$/, "");
  if (!trimmed) return { status: "cancel" };
  return {
    status: "ok",
    path: resolveRealPath(trimmed),
    existed: pathExisted(trimmed),
  };
}

function pathExisted(filePath: string): boolean {
  try {
    return existsSync(filePath);
  } catch {
    return false;
  }
}

async function runOsascript(script: string): Promise<NativeDialogResult> {
  try {
    const { stdout } = await execFileAsync("osascript", ["-e", script], { encoding: "utf8" });
    const chosen = stdout.trim();
    if (!chosen) return { status: "cancel" };
    return nativeChosenResult(chosen);
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === "ENOENT") return { status: "unsupported" };
    return { status: "cancel" };
  }
}

async function runPowerShell(script: string, env: NodeJS.ProcessEnv): Promise<NativeDialogResult> {
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-STA", "-Command", script],
      { encoding: "utf8", env: { ...process.env, ...env } },
    );
    const chosen = stdout.trim();
    if (!chosen) return { status: "cancel" };
    return nativeChosenResult(chosen);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === "ENOENT") return { status: "unsupported" };
    return { status: "cancel" };
  }
}

async function runZenity(args: string[]): Promise<NativeDialogResult> {
  try {
    const { stdout } = await execFileAsync("zenity", args, { encoding: "utf8" });
    const chosen = stdout.trim();
    if (!chosen) return { status: "cancel" };
    return nativeChosenResult(chosen);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === "ENOENT") return { status: "unsupported" };
    return { status: "cancel" };
  }
}

let zenityKnown: boolean | undefined;

export async function zenityAvailable(): Promise<boolean> {
  if (zenityKnown !== undefined) return zenityKnown;
  try {
    await execFileAsync("zenity", ["--version"], { encoding: "utf8" });
    zenityKnown = true;
  } catch {
    zenityKnown = false;
  }
  return zenityKnown;
}

export async function nativeDialogSupport(): Promise<NativeDialogSupport> {
  if (process.platform === "darwin" || process.platform === "win32") {
    return { saveFile: true, openFile: true, folder: true };
  }
  const zenity = await zenityAvailable();
  return { saveFile: zenity, openFile: zenity, folder: zenity };
}

function dialogPrompt(request: NativeDialogRequest): string {
  if (request.prompt?.trim()) return request.prompt.trim();
  if (request.kind === "open-file") return "Open";
  return "Export";
}

function windowsFilter(extension?: string): string {
  if (!extension) return "All files (*.*)|*.*";
  const star = `*${extension}`;
  return `Design (${star})|${star}|All files (*.*)|*.*`;
}

export function createNativeDialogRunner(): NativeDialogRunner {
  return async (request) => {
    const defaultDir = existingDirectory(request.defaultDirectory);
    const defaultName = path.basename(request.defaultName?.trim() || "export.png") || "export.png";
    const prompt = dialogPrompt(request);

    if (process.platform === "darwin") {
      if (request.kind === "save-file") {
        let script = `choose file name with prompt ${appleScriptString(prompt)} default name ${appleScriptString(defaultName)}`;
        if (defaultDir) script += ` default location POSIX file ${appleScriptString(defaultDir)}`;
        return runOsascript(`POSIX path of (${script})`);
      }
      if (request.kind === "open-file") {
        let script = `choose file with prompt ${appleScriptString(prompt)}`;
        if (defaultDir) script += ` default location POSIX file ${appleScriptString(defaultDir)}`;
        return runOsascript(`POSIX path of (${script})`);
      }
      let script = `choose folder with prompt ${appleScriptString(prompt)}`;
      if (defaultDir) script += ` default location POSIX file ${appleScriptString(defaultDir)}`;
      return runOsascript(`POSIX path of (${script})`);
    }

    if (process.platform === "win32") {
      const env = {
        LOCAL_DESIGN_DIALOG_NAME: defaultName,
        LOCAL_DESIGN_DIALOG_DIR: defaultDir ?? "",
        LOCAL_DESIGN_DIALOG_FILTER: windowsFilter(request.extension),
      };
      if (request.kind === "save-file") {
        return runPowerShell(
          `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.SaveFileDialog; $d.OverwritePrompt = $true; $d.FileName = $env:LOCAL_DESIGN_DIALOG_NAME; if ($env:LOCAL_DESIGN_DIALOG_DIR) { $d.InitialDirectory = $env:LOCAL_DESIGN_DIALOG_DIR }; $d.Filter = $env:LOCAL_DESIGN_DIALOG_FILTER; if ($d.ShowDialog() -eq 'OK') { [Console]::Out.Write($d.FileName); exit 0 }; exit 1`,
          env,
        );
      }
      if (request.kind === "open-file") {
        return runPowerShell(
          `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.CheckFileExists = $true; $d.FileName = $env:LOCAL_DESIGN_DIALOG_NAME; if ($env:LOCAL_DESIGN_DIALOG_DIR) { $d.InitialDirectory = $env:LOCAL_DESIGN_DIALOG_DIR }; $d.Filter = $env:LOCAL_DESIGN_DIALOG_FILTER; if ($d.ShowDialog() -eq 'OK') { [Console]::Out.Write($d.FileName); exit 0 }; exit 1`,
          env,
        );
      }
      return runPowerShell(
        `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; if ($env:LOCAL_DESIGN_DIALOG_DIR) { $d.SelectedPath = $env:LOCAL_DESIGN_DIALOG_DIR }; if ($d.ShowDialog() -eq 'OK') { [Console]::Out.Write($d.SelectedPath); exit 0 }; exit 1`,
        env,
      );
    }

    if (!(await zenityAvailable())) return { status: "unsupported" };
    if (request.kind === "save-file") {
      const filename = defaultDir ? path.join(defaultDir, defaultName) : defaultName;
      const args = ["--file-selection", "--save", "--confirm-overwrite", "--filename", filename, `--title=${prompt}`];
      if (request.extension) {
        args.push(`--file-filter=Design | *${request.extension}`, "--file-filter=All | *");
      }
      return runZenity(args);
    }
    if (request.kind === "open-file") {
      const args = ["--file-selection", `--title=${prompt}`];
      if (defaultDir) args.push("--filename", `${defaultDir}${path.sep}`);
      if (request.extension) {
        args.push(`--file-filter=Design | *${request.extension}`, "--file-filter=All | *");
      }
      return runZenity(args);
    }
    const args = ["--file-selection", "--directory", `--title=${prompt}`];
    if (defaultDir) args.push("--filename", `${defaultDir}${path.sep}`);
    return runZenity(args);
  };
}

export class ExportDestinationStore {
  private readonly dests = new Map<string, ExportDestination>();

  constructor(private readonly runDialog: NativeDialogRunner) {}

  async choose(
    kind: "file" | "directory",
    options: { defaultName?: string; defaultDirectory?: string },
  ): Promise<{ status: "ok"; handle: string; displayPath: string } | { status: "cancel" } | { status: "unsupported" }> {
    const result = await this.runDialog({
      kind: kind === "file" ? "save-file" : "choose-folder",
      defaultName: options.defaultName,
      defaultDirectory: options.defaultDirectory,
    });
    if (result.status !== "ok") return result;
    const resolved = resolveRealPath(result.path);
    try {
      const stat = lstatSync(resolved);
      if (kind === "file" && stat.isDirectory()) {
        throw new ExportHandleError(400, "Save location must be a file, not a folder");
      }
      if (kind === "directory" && !stat.isDirectory()) {
        throw new ExportHandleError(400, "Export location must be a folder");
      }
    } catch (error) {
      if (error instanceof ExportHandleError) throw error;
      if (kind === "directory") {
        throw new ExportHandleError(400, "Export location must be a folder");
      }
    }
    const handle = randomBytes(18).toString("base64url");
    this.dests.set(handle, {
      handle,
      kind,
      path: resolved,
      overwriteConfirmed: kind === "file" && result.existed,
    });
    return { status: "ok", handle, displayPath: resolved };
  }

  require(handle: unknown, kind?: "file" | "directory"): ExportDestination {
    if (typeof handle !== "string" || !handle.trim()) {
      throw new ExportHandleError(400, "Export destination is required");
    }
    const dest = this.dests.get(handle);
    if (!dest) {
      throw new ExportHandleError(400, "Unknown or expired export destination");
    }
    if (kind && dest.kind !== kind) {
      throw new ExportHandleError(
        400,
        kind === "file" ? "Expected a file destination" : "Expected a folder destination",
      );
    }
    return dest;
  }
}
