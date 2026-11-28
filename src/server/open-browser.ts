import { spawn } from "node:child_process";

export interface BrowserOpenCommand {
  command: string;
  args: string[];
}

/**
 * Windows uses rundll32 rather than `cmd /c start`: `start` is a cmd builtin
 * that cannot be spawned directly, and cmd would reinterpret `%` and `&` in the URL.
 */
export function browserOpenCommand(url: string, platform: NodeJS.Platform): BrowserOpenCommand {
  if (platform === "darwin") return { command: "open", args: [url] };
  if (platform === "win32") return { command: "rundll32", args: ["url.dll,FileProtocolHandler", url] };
  return { command: "xdg-open", args: [url] };
}

export function openBrowser(url: string): void {
  const { command, args } = browserOpenCommand(url, process.platform);
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    // Opening a browser is best effort; the URL is already printed.
  }
}
