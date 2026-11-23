import { DEFAULTS } from "../constants.js";

export interface ServerArgs {
  host: string;
  port: number;
  file?: string;
  workspace?: string;
  openBrowser: boolean;
}

export function parseServerArgs(argv = process.argv.slice(2)): ServerArgs {
  const get = (name: string) => {
    const index = argv.indexOf(name);
    return index === -1 ? undefined : argv[index + 1];
  };
  return {
    host: get("--host") ?? process.env.LOCAL_DESIGN_HOST ?? DEFAULTS.serverHost,
    port: Number(get("--port") ?? process.env.LOCAL_DESIGN_PORT ?? DEFAULTS.serverPort),
    file: get("--file"),
    workspace: get("--workspace") ?? process.env.LOCAL_DESIGN_WORKSPACE,
    openBrowser: !argv.includes("--no-open"),
  };
}
