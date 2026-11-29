#!/usr/bin/env node
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULTS, FILE_EXTENSION, TOOL_NAME } from "../constants.js";
import {
  addFrameOp,
  addNodesOp,
  booleanNodesOp,
  createDocumentFile,
  deleteNodesOp,
  duplicateNodesOp,
  alignNodesOp,
  distributeNodesOp,
  exportReviewOp,
  exportAllOp,
  exportPngOp,
  exportSvgOp,
  getNodeOp,
  groupNodesOp,
  listFramesOp,
  listNodesOp,
  getStyleOp,
  openDocumentFile,
  reorderNodesOp,
  setStyleOp,
  ungroupNodeOp,
  updateFrameOp,
  updateNodesOp,
  vectorizeImageOp,
} from "../core/ops.js";
import { contactSheetOp } from "../core/contact-sheet.js";
import { STYLE_KINDS } from "../core/keys.js";
import { resolveRealPath } from "../core/paths.js";
import { toMcpJson } from "../core/serialize.js";
import { checkSet, type SetCheckResult } from "../core/set-check.js";
import { DOCUMENT_TEMPLATES, EXPORT_PRESETS } from "../core/templates.js";
import type {
  AddNodeInput,
  BooleanOp,
  FrameInput,
  NodeType,
  Paint,
  ReorderAction,
  ReturnMode,
  StylePatch,
} from "../core/types.js";

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function returnMode(args: string[]): ReturnMode {
  return argValue(args, "--return") === "full" ? "full" : "ids";
}

function flagValuesOf(args: string[], names: string[]): Set<string> {
  const values = names.map((name) => argValue(args, name)).filter((item): item is string => Boolean(item));
  return new Set(values);
}

function positionalArgs(args: string[], skipNames: string[] = []): string[] {
  const skip = flagValuesOf(args, ["--return", ...skipNames]);
  return args.filter((item) => !item.startsWith("--") && !skip.has(item));
}

function fail(message: string, code = 1): never {
  process.stderr.write(`${TOOL_NAME}: ${message}\n`);
  process.exit(code);
}

function isFlagToken(value: string | undefined): boolean {
  return Boolean(value && value.startsWith("--") && value.length > 2);
}

function argValue(args: string[], name: string): string | undefined {
  const prefix = `${name}=`;
  for (let i = 0; i < args.length; i += 1) {
    const item = args[i];
    if (item === name) {
      const value = args[i + 1];
      if (value === undefined || isFlagToken(value)) return undefined;
      return value;
    }
    if (item.startsWith(prefix)) return item.slice(prefix.length);
  }
  return undefined;
}

function flag(args: string[], name: string): boolean {
  return args.some((item) => {
    if (item === name) return true;
    if (!item.startsWith(`${name}=`)) return false;
    const raw = item.slice(name.length + 1).toLowerCase();
    return raw === "" || raw === "true" || raw === "1" || raw === "yes";
  });
}

function argValues(args: string[], name: string): string[] {
  const out: string[] = [];
  const prefix = `${name}=`;
  for (let i = 0; i < args.length; i += 1) {
    const item = args[i];
    if (item === name) {
      const value = args[i + 1];
      if (value !== undefined && !isFlagToken(value)) out.push(value);
    } else if (item.startsWith(prefix)) {
      out.push(item.slice(prefix.length));
    }
  }
  return out;
}

function optionalNumberFlag(args: string[], name: string): number | undefined {
  const raw = argValue(args, name);
  if (raw === undefined || raw === "") return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value)) fail(`${name} must be a number (got ${JSON.stringify(raw)})`);
  return value;
}

function parseJsonFlag<T>(args: string[], name: string): T | undefined {
  const raw = argValue(args, name);
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    fail(`Invalid JSON for ${name}`);
  }
}

function nodeInputFromFlags(args: string[]): AddNodeInput {
  const json = parseJsonFlag<AddNodeInput>(args, "--json");
  if (json) return json;
  const type = (argValue(args, "--type") ?? "rect") as NodeType;
  const num = (name: string) => {
    const value = argValue(args, name);
    return value === undefined ? undefined : Number(value);
  };
  const str = (name: string) => argValue(args, name);
  const nullable = (name: string): Paint | undefined => {
    const value = argValue(args, name);
    if (value === undefined) return undefined;
    if (value === "none" || value === "null") return null;
    if (value.startsWith("{")) {
      try {
        return JSON.parse(value) as Paint;
      } catch {
        fail(`Invalid JSON for ${name}`);
      }
    }
    return value;
  };
  return {
    type,
    name: str("--name"),
    x: num("--x"),
    y: num("--y"),
    width: num("--width"),
    height: num("--height"),
    rotation: num("--rotation"),
    scaleX: num("--scale-x"),
    scaleY: num("--scale-y"),
    opacity: num("--opacity"),
    fill: nullable("--fill"),
    stroke: nullable("--stroke"),
    strokeWidth: num("--stroke-width"),
    strokeAlign: str("--stroke-align") as AddNodeInput["strokeAlign"],
    strokeLineJoin: str("--stroke-join") as AddNodeInput["strokeLineJoin"],
    strokeLineCap: str("--stroke-cap") as AddNodeInput["strokeLineCap"],
    cornerRadius: num("--corner-radius"),
    d: str("--d"),
    content: str("--content"),
    fontFamily: str("--font-family"),
    fontSize: num("--font-size"),
    fontWeight: num("--font-weight"),
    src: str("--src"),
    x1: num("--x1"),
    y1: num("--y1"),
    x2: num("--x2"),
    y2: num("--y2"),
    effects: parseJsonFlag(args, "--effects"),
    outline: parseJsonFlag(args, "--outline"),
    clip: flag(args, "--clip") ? true : flag(args, "--no-clip") ? false : undefined,
    pivotX: num("--pivot-x"),
    pivotY: num("--pivot-y"),
    seam: flag(args, "--seam") ? true : flag(args, "--no-seam") ? false : undefined,
    role: str("--role") as AddNodeInput["role"],
    blendMode: str("--blend") as AddNodeInput["blendMode"],
    use: parseJsonFlag(args, "--use"),
  };
}

function frameInputFromFlags(args: string[]): FrameInput {
  const num = (name: string) => {
    const value = argValue(args, name);
    return value === undefined ? undefined : Number(value);
  };
  const fillRaw = argValue(args, "--fill");
  const json = parseJsonFlag(args, "--json") as FrameInput | undefined;
  const adjust = parseJsonFlag(args, "--adjust") as FrameInput["adjust"] | undefined;
  const vignette = parseJsonFlag(args, "--vignette") as FrameInput["vignette"] | undefined;
  return {
    ...(json ?? {}),
    name: argValue(args, "--name") ?? json?.name,
    x: num("--x") ?? json?.x,
    y: num("--y") ?? json?.y,
    width: num("--width") ?? json?.width,
    height: num("--height") ?? json?.height,
    fill: fillRaw === undefined ? json?.fill : fillRaw === "none" || fillRaw === "null" ? null : fillRaw,
    adjust: adjust ?? json?.adjust,
    vignette: vignette ?? json?.vignette,
  };
}

async function openEditor(filePath: string, extra: string[]): Promise<void> {
  const host = argValue(extra, "--host") ?? DEFAULTS.serverHost;
  const port = Number(argValue(extra, "--port") ?? DEFAULTS.serverPort);
  const workspace = argValue(extra, "--workspace") ?? path.dirname(filePath);
  const here = path.dirname(fileURLToPath(import.meta.url));
  const prodJs = path.resolve(here, "../server/prod.js");
  const prodTs = path.resolve(here, "../server/prod.ts");
  const devTs = path.resolve(here, "../server/dev.ts");
  const { existsSync } = await import("node:fs");
  const script = existsSync(prodJs) ? prodJs : existsSync(devTs) ? devTs : existsSync(prodTs) ? prodTs : undefined;
  if (!script) fail("Could not find editor server. Run npm run build.");
  const args = ["--file", filePath, "--host", host, "--port", String(port), "--workspace", workspace];
  const child = script.endsWith(".ts")
    ? spawn("npx", ["tsx", script, ...args], { stdio: "inherit" })
    : spawn(process.execPath, [script, ...args], { stdio: "inherit" });
  const code: number = await new Promise((resolve) => {
    child.on("exit", (exitCode) => resolve(exitCode ?? 0));
  });
  process.exit(code);
}

function usage(): string {
  return `Usage: ${TOOL_NAME} <command> [options]

Commands:
  create <file> [--name Name] [--template "Game icon 512"] [--width 512] [--height 512] [--fill none] [--no-frame]
                              Create a new ${FILE_EXTENSION} document
                              Templates: ${DOCUMENT_TEMPLATES.map((item) => item.label).join(", ")}
  open <file>                   Open the editor for a document
  list-frames <file>
  list-nodes <file> [--frame <id>]
  get-node <file> <id>
  add-node <file> [--type rect] [--x 0] [--json '{...}']
  add-nodes <file> --json '[{...}]'
  update-node <file> <id> [--fill '#f00'] [--use '{"fill":"ink"}'] [--json '{...}']
  delete-node <file> <id...>
  group <file> <id...> [--return full]
  ungroup <file> <id> [--return full]
  duplicate <file> <id...> [--dx 24] [--dy 24] [--return full]
  boolean <file> <union|subtract|intersect|exclude> <id...> [--radius 8]
  reorder <file> <id...> --to forward|backward|front|back|index [--index 0]
  vectorize <file> --node <id> [--colors 8] [--detail 4] [--smooth 2] [--remove-background]
  add-frame <file> [--name Frame] [--width 512] [--height 512] [--fill none]
  update-frame <file> <id> [--width 512] [--height 512] [--fill none] [--adjust '{"contrast":0.1}'] [--vignette '{"amount":0.5}'] [--json '{...}']
  align <file> <id...> --to left|center|right|top|middle|bottom [--relative-to auto|parent|selection]
  distribute <file> <id...> --axis horizontal|vertical [--gap 24]
  review <file> --out <png> [--frame <id>] [--sizes 640w,320w,160w] [--no-gray]
  contact-sheet <file...> --out <png> [--frames a,b] [--size 160w] [--columns N] [--gray]
  export-png <file> --out <png> [--frame <id>] [--size 1x] [--preset "Roblox 512"] [--transparent] [--ids id,id] [--asset-root <dir>]
  export-svg <file> --out <svg> [--frame <id>] [--transparent] [--ids id,id] [--asset-root <dir>]
  export-all <file> --out-dir <dir> [--formats png,svg] [--sizes 1x,2x] [--preset "1x, 2x"] [--pattern '{name}@{size}.{ext}'] [--asset-root <dir>]
                              Presets: ${EXPORT_PRESETS.map((item) => item.label).join(", ")} (--size/--sizes override)
  style show <file>             Style tokens and the nodes using each
  style set <file> [--color ink=#1b1b2f] [--outline thick=12:ink] [--glow soft=#ffd34d:16[:spread[:opacity]]] [--delete name]
                              Merge tokens (repeat flags); bind nodes with update-node --use
  check-set <file...> [--palette '#a,#b'] [--color-tolerance 12] [--outline-tolerance 0.25] [--outline-min-px 2]
            [--silhouette-tolerance 0.15] [--asset-root <dir>] [--json]
                              Treat every frame as one icon of a set and list outliers:
                              off_palette (palette = color tokens + --palette), outline_width
                              (group outline widths; stroke widths in frames without group
                              outlines; scaled to a 512 px frame), silhouette_size
`;
}

async function main(): Promise<void> {
  const [, , command, ...rest] = process.argv;
  if (!command || command === "-h" || command === "--help") {
    process.stdout.write(usage());
    return;
  }

  try {
    switch (command) {
      case "create": {
        const file = rest[0];
        if (!file) fail("create requires a file path");
        const frame = flag(rest, "--no-frame") ? false : frameInputFromFlags(rest.slice(1));
        const doc = await createDocumentFile(file, argValue(rest, "--name"), frame, argValue(rest, "--template"));
        printJson({
          path: resolveRealPath(file),
          id: doc.name,
          revision: doc.revision,
          frames: doc.pages[0]?.frames.map((item) => ({
            id: item.id,
            width: item.width,
            height: item.height,
            fill: item.fill,
          })),
        });
        break;
      }
      case "open": {
        const file = rest[0];
        if (!file) fail("open requires a file path");
        await createIfMissing(file);
        await openEditor(resolveRealPath(file), rest.slice(1));
        break;
      }
      case "list-frames": {
        const file = rest[0];
        if (!file) fail("list-frames requires a file path");
        printJson(await listFramesOp(file));
        break;
      }
      case "list-nodes": {
        const file = rest[0];
        if (!file) fail("list-nodes requires a file path");
        printJson(await listNodesOp(file, argValue(rest, "--frame")));
        break;
      }
      case "get-node": {
        const [file, id] = rest;
        if (!file || !id) fail("get-node requires <file> <id>");
        printJson(await getNodeOp(file, id));
        break;
      }
      case "add-node": {
        const file = rest[0];
        if (!file) fail("add-node requires a file path");
        const created = await addNodesOp(
          file,
          [nodeInputFromFlags(rest.slice(1))],
          argValue(rest, "--parent"),
          returnMode(rest),
        );
        printJson(created);
        break;
      }
      case "add-nodes": {
        const file = rest[0];
        if (!file) fail("add-nodes requires a file path");
        const nodes = parseJsonFlag<AddNodeInput[]>(rest, "--json");
        if (!nodes) fail("add-nodes requires --json");
        printJson(await addNodesOp(file, nodes, argValue(rest, "--parent"), returnMode(rest)));
        break;
      }
      case "update-node": {
        const [file, id] = rest;
        if (!file || !id) fail("update-node requires <file> <id>");
        const patch = parseJsonFlag<Record<string, unknown>>(rest, "--json") ?? patchFromFlags(rest);
        printJson(await updateNodesOp(file, [{ id, patch }], returnMode(rest)));
        break;
      }
      case "delete-node": {
        const [file, ...ids] = positionalArgs(rest);
        if (!file || ids.length === 0) fail("delete-node requires <file> <id...>");
        printJson(await deleteNodesOp(file, ids, returnMode(rest)));
        break;
      }
      case "group": {
        const [file, ...ids] = positionalArgs(rest);
        if (!file || ids.length === 0) fail("group requires <file> <id...>");
        printJson(await groupNodesOp(file, ids, returnMode(rest)));
        break;
      }
      case "ungroup": {
        const [file, id] = rest;
        if (!file || !id) fail("ungroup requires <file> <id>");
        printJson(await ungroupNodeOp(file, id, returnMode(rest)));
        break;
      }
      case "add-frame": {
        const file = rest[0];
        if (!file) fail("add-frame requires a file path");
        printJson(await addFrameOp(file, frameInputFromFlags(rest.slice(1))));
        break;
      }
      case "update-frame": {
        const [file, id] = rest;
        if (!file || !id) fail("update-frame requires <file> <id>");
        printJson(await updateFrameOp(file, id, frameInputFromFlags(rest.slice(2))));
        break;
      }
      case "duplicate": {
        const [file, ...ids] = positionalArgs(rest, ["--dx", "--dy"]);
        if (!file || ids.length === 0) fail("duplicate requires <file> <id...>");
        const dx = argValue(rest, "--dx");
        const dy = argValue(rest, "--dy");
        printJson(
          await duplicateNodesOp(
            file,
            ids,
            {
              x: dx === undefined ? undefined : Number(dx),
              y: dy === undefined ? undefined : Number(dy),
            },
            returnMode(rest),
          ),
        );
        break;
      }
      case "boolean": {
        const file = rest[0];
        const op = rest[1] as BooleanOp;
        const radiusRaw = argValue(rest, "--radius");
        const skip = flagValuesOf(rest, ["--radius", "--return"]);
        const ids = rest.slice(2).filter((item) => !item.startsWith("--") && !skip.has(item));
        if (!file || !op || ids.length === 0) fail("boolean requires <file> <union|subtract|intersect|exclude> <id...>");
        printJson(
          await booleanNodesOp(file, ids, op, radiusRaw === undefined ? 0 : Number(radiusRaw), returnMode(rest)),
        );
        break;
      }
      case "vectorize": {
        const file = rest[0];
        const nodeId = argValue(rest, "--node") ?? argValue(rest, "--id");
        if (!file || !nodeId || file.startsWith("--")) fail("vectorize requires <file> --node <id>");
        printJson(
          await vectorizeImageOp(
            file,
            nodeId,
            {
              colors: optionalNumberFlag(rest, "--colors"),
              detail: optionalNumberFlag(rest, "--detail"),
              smooth: optionalNumberFlag(rest, "--smooth"),
              removeBackground: flag(rest, "--remove-background"),
              assetRoots: argValues(rest, "--asset-root"),
            },
            returnMode(rest),
          ),
        );
        break;
      }
      case "reorder": {
        const file = rest[0];
        const to = argValue(rest, "--to") as ReorderAction["to"] | undefined;
        const indexRaw = argValue(rest, "--index");
        const skip = flagValuesOf(rest, ["--to", "--index", "--return"]);
        const ids = rest.slice(1).filter((item) => !item.startsWith("--") && !skip.has(item));
        if (!file || ids.length === 0 || !to) fail("reorder requires <file> <id...> --to forward|backward|front|back|index");
        const action: ReorderAction =
          to === "index" ? { to: "index", index: Number(indexRaw ?? 0) } : { to };
        printJson(await reorderNodesOp(file, ids, action, returnMode(rest)));
        break;
      }
      case "align": {
        const file = rest[0];
        const to = argValue(rest, "--to");
        const skip = flagValuesOf(rest, ["--to", "--relative-to", "--return"]);
        const ids = rest.slice(1).filter((item) => !item.startsWith("--") && !skip.has(item));
        if (!file || ids.length === 0 || !to) fail("align requires <file> <id...> --to left|center|right|top|middle|bottom");
        const relativeTo = (argValue(rest, "--relative-to") ?? "auto") as "auto" | "parent" | "selection";
        printJson(
          await alignNodesOp(file, ids, to as "left" | "center" | "right" | "top" | "middle" | "bottom", relativeTo, returnMode(rest)),
        );
        break;
      }
      case "distribute": {
        const file = rest[0];
        const axis = argValue(rest, "--axis");
        const gapRaw = argValue(rest, "--gap");
        const skip = flagValuesOf(rest, ["--axis", "--gap", "--return"]);
        const ids = rest.slice(1).filter((item) => !item.startsWith("--") && !skip.has(item));
        if (!file || ids.length === 0 || (axis !== "horizontal" && axis !== "vertical")) {
          fail("distribute requires <file> <id...> --axis horizontal|vertical [--gap 24]");
        }
        printJson(
          await distributeNodesOp(file, ids, axis, gapRaw === undefined ? undefined : Number(gapRaw), returnMode(rest)),
        );
        break;
      }
      case "review": {
        const file = rest[0];
        const out = argValue(rest, "--out");
        if (!file || !out) fail("review requires <file> --out <png>");
        const { png: _png, ...summary } = await exportReviewOp(file, {
          frameId: argValue(rest, "--frame"),
          sizes: argValue(rest, "--sizes")?.split(",").map((part) => part.trim()).filter(Boolean),
          grayscale: !flag(rest, "--no-gray"),
          outPath: out,
          assetRoots: argValues(rest, "--asset-root"),
        });
        printJson(summary);
        break;
      }
      case "contact-sheet": {
        const valueFlags = new Set(["--out", "--frames", "--size", "--columns", "--asset-root"]);
        const files = rest.filter(
          (item, index) => !item.startsWith("--") && !(index > 0 && valueFlags.has(rest[index - 1])),
        );
        const out = argValue(rest, "--out");
        if (files.length === 0 || !out) fail("contact-sheet requires <file...> --out <png>");
        const columns = argValue(rest, "--columns");
        const { png: _png, ...summary } = await contactSheetOp(files[0], {
          paths: files.slice(1),
          frameIds: argValue(rest, "--frames")?.split(",").map((part) => part.trim()).filter(Boolean),
          cellSize: argValue(rest, "--size"),
          columns: columns === undefined ? undefined : Number(columns),
          grayscale: flag(rest, "--gray"),
          outPath: out,
          assetRoots: argValues(rest, "--asset-root"),
        });
        printJson(summary);
        break;
      }
      case "export-png": {
        const file = rest[0];
        const out = argValue(rest, "--out");
        if (!file || !out) fail("export-png requires <file> --out <png>");
        if (argValue(rest, "--scale") !== undefined) fail("export-png uses --size (2x, 0.5x, 64w, 128h), not --scale");
        if (argValue(rest, "--nodes") !== undefined) fail("export-png uses --ids, not --nodes");
        printJson(
          await exportPngOp(file, out, {
            frameId: argValue(rest, "--frame"),
            ids: argValue(rest, "--ids")?.split(",").map((part) => part.trim()).filter(Boolean),
            size: argValue(rest, "--size") ?? undefined,
            preset: argValue(rest, "--preset"),
            transparent: flag(rest, "--transparent"),
            assetRoots: argValues(rest, "--asset-root"),
          }),
        );
        break;
      }
      case "export-svg": {
        const file = rest[0];
        const out = argValue(rest, "--out");
        if (!file || !out) fail("export-svg requires <file> --out <svg>");
        if (argValue(rest, "--nodes") !== undefined) fail("export-svg uses --ids, not --nodes");
        printJson(
          await exportSvgOp(file, out, {
            frameId: argValue(rest, "--frame"),
            ids: argValue(rest, "--ids")?.split(",").map((part) => part.trim()).filter(Boolean),
            transparent: flag(rest, "--transparent"),
            assetRoots: argValues(rest, "--asset-root"),
          }),
        );
        break;
      }
      case "export-all": {
        const file = rest[0];
        const outDir = argValue(rest, "--out-dir");
        if (!file || !outDir) fail("export-all requires <file> --out-dir <dir>");
        if (argValue(rest, "--scales") !== undefined) fail("export-all uses --sizes (2x, 0.5x, 64w, 128h), not --scales");
        const formats = argValue(rest, "--formats")?.split(",") as Array<"png" | "svg"> | undefined;
        const sizes = argValue(rest, "--sizes")?.split(",").map((part) => part.trim()).filter(Boolean);
        printJson(
          await exportAllOp(file, {
            outDir,
            formats,
            sizes,
            preset: argValue(rest, "--preset"),
            frameIds: argValue(rest, "--frames")?.split(","),
            pattern: argValue(rest, "--pattern"),
            transparent: flag(rest, "--transparent"),
            assetRoots: argValues(rest, "--asset-root"),
          }),
        );
        break;
      }
      case "style": {
        const [sub, file] = rest;
        if ((sub !== "show" && sub !== "set") || !file || file.startsWith("--")) {
          fail("style requires show <file> or set <file> [--color name=#hex] [--outline name=width:color] [--glow name=color:blur[:spread[:opacity]]] [--delete name]");
        }
        if (sub === "show") printJson(await getStyleOp(file));
        else printJson(await setStyleOp(file, await stylePatchFromFlags(file, rest.slice(2))));
        break;
      }
      case "check-set": {
        const files = positionalArgs(rest, [
          "--palette",
          "--color-tolerance",
          "--outline-tolerance",
          "--outline-min-px",
          "--silhouette-tolerance",
          "--asset-root",
        ]);
        if (files.length === 0) fail("check-set requires <file...>");
        const result = await checkSet({
          files,
          palette: argValue(rest, "--palette")?.split(",").map((part) => part.trim()).filter(Boolean),
          colorTolerance: optionalNumberFlag(rest, "--color-tolerance"),
          outlineTolerance: optionalNumberFlag(rest, "--outline-tolerance"),
          outlineMinPx: optionalNumberFlag(rest, "--outline-min-px"),
          silhouetteTolerance: optionalNumberFlag(rest, "--silhouette-tolerance"),
          assetRoots: argValues(rest, "--asset-root"),
        });
        process.stdout.write(flag(rest, "--json") ? `${toMcpJson(result)}\n` : formatSetCheck(result));
        break;
      }
      default:
        fail(`Unknown command: ${command}\n${usage()}`);
    }
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

function patchFromFlags(args: string[]): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  const map: Array<[string, string, "string" | "number" | "nullable"]> = [
    ["--name", "name", "string"],
    ["--x", "x", "number"],
    ["--y", "y", "number"],
    ["--width", "width", "number"],
    ["--height", "height", "number"],
    ["--rotation", "rotation", "number"],
    ["--scale-x", "scaleX", "number"],
    ["--scale-y", "scaleY", "number"],
    ["--opacity", "opacity", "number"],
    ["--fill", "fill", "nullable"],
    ["--stroke", "stroke", "nullable"],
    ["--stroke-width", "strokeWidth", "number"],
    ["--stroke-align", "strokeAlign", "string"],
    ["--stroke-join", "strokeLineJoin", "string"],
    ["--stroke-cap", "strokeLineCap", "string"],
    ["--corner-radius", "cornerRadius", "number"],
    ["--content", "content", "string"],
    ["--font-family", "fontFamily", "string"],
    ["--font-size", "fontSize", "number"],
    ["--font-weight", "fontWeight", "number"],
    ["--d", "d", "string"],
    ["--src", "src", "string"],
    ["--pivot-x", "pivotX", "number"],
    ["--pivot-y", "pivotY", "number"],
    ["--blend", "blendMode", "string"],
    ["--role", "role", "string"],
  ];
  for (const [flagName, key, kind] of map) {
    const value = argValue(args, flagName);
    if (value === undefined) continue;
    if (kind === "number") patch[key] = Number(value);
    else if (kind === "nullable") {
      if (value === "none" || value === "null") patch[key] = null;
      else if (value.startsWith("{") || value.startsWith("[")) {
        try {
          patch[key] = JSON.parse(value);
        } catch {
          fail(`Invalid JSON for ${flagName}`);
        }
      } else patch[key] = value;
    } else patch[key] = value;
  }
  const effects = parseJsonFlag(args, "--effects");
  if (effects) patch.effects = effects;
  const outline = parseJsonFlag(args, "--outline");
  if (outline !== undefined) patch.outline = outline;
  const use = parseJsonFlag(args, "--use");
  if (use !== undefined) patch.use = use;
  if (flag(args, "--clip")) patch.clip = true;
  if (flag(args, "--no-clip")) patch.clip = false;
  if (flag(args, "--seam")) patch.seam = true;
  if (flag(args, "--no-seam")) patch.seam = false;
  if (flag(args, "--hide")) patch.visible = false;
  if (flag(args, "--show")) patch.visible = true;
  if (flag(args, "--lock")) patch.locked = true;
  if (flag(args, "--unlock")) patch.locked = false;
  return patch;
}

function splitAssignment(value: string, flagName: string): [string, string] {
  const at = value.indexOf("=");
  if (at <= 0) fail(`${flagName} expects name=value (got ${JSON.stringify(value)})`);
  return [value.slice(0, at), value.slice(at + 1)];
}

function tokenNumber(raw: string | undefined, label: string, flagName: string): number | undefined {
  if (raw === undefined || raw === "") return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value)) fail(`${flagName}: ${label} must be a number (got ${JSON.stringify(raw)})`);
  return value;
}

async function stylePatchFromFlags(file: string, args: string[]): Promise<StylePatch> {
  // Null-prototype maps keep a name like "__proto__" as a key, so core rejects it by name.
  const patch: Required<StylePatch> = { colors: Object.create(null), outlines: Object.create(null), glows: Object.create(null) };
  for (const item of argValues(args, "--color")) {
    const [name, color] = splitAssignment(item, "--color");
    patch.colors[name] = color;
  }
  for (const item of argValues(args, "--outline")) {
    const [name, value] = splitAssignment(item, "--outline");
    const [width, color] = value.split(":");
    if (!color) fail(`--outline expects name=width:color (got ${JSON.stringify(item)})`);
    patch.outlines[name] = { width: tokenNumber(width, "width", "--outline") ?? 0, color };
  }
  for (const item of argValues(args, "--glow")) {
    const [name, value] = splitAssignment(item, "--glow");
    const [color, blur, spread, opacity] = value.split(":");
    if (!color || blur === undefined) fail(`--glow expects name=color:blur[:spread[:opacity]] (got ${JSON.stringify(item)})`);
    patch.glows[name] = {
      color,
      blur: tokenNumber(blur, "blur", "--glow") ?? 0,
      spread: tokenNumber(spread, "spread", "--glow"),
      opacity: tokenNumber(opacity, "opacity", "--glow"),
    };
  }
  const deletions = argValues(args, "--delete");
  if (deletions.length) {
    const style = (await openDocumentFile(file)).style ?? {};
    for (const name of deletions) {
      const kinds = STYLE_KINDS.filter((kind) => Object.hasOwn(style[kind] ?? {}, name));
      if (!kinds.length) fail(`No style token named ${JSON.stringify(name)}`);
      for (const kind of kinds) patch[kind][name] = null;
    }
  }
  return patch;
}

function formatSetCheck(result: SetCheckResult): string {
  const { summary } = result;
  const round = (value: number) => Math.round(value * 100) / 100;
  const lines = [
    `${summary.files} file(s), ${summary.frames} frame(s), palette ${summary.paletteSize} color(s), ${summary.outliers} outlier(s)`,
  ];
  for (const item of result.outliers) {
    const where = `${item.path} frame "${item.frameName}" (${item.frameId})`;
    if (item.kind === "off_palette") {
      lines.push(`off_palette      ${where} node ${item.nodeId} ${item.property} ${item.color}, nearest ${item.nearest} (distance ${round(item.distance)})`);
    } else if (item.kind === "outline_width") {
      lines.push(`outline_width    ${where} node ${item.nodeId} ${item.source} ${round(item.width)}px = ${round(item.normalized)} at 512, median ${round(item.median)}`);
    } else {
      lines.push(`silhouette_size  ${where} ${round(item.fraction * 100)}% of the frame, median ${round(item.median * 100)}%`);
    }
  }
  for (const note of summary.notes) lines.push(`note: ${note}`);
  if (result.stats.colors?.length) {
    lines.push(`most used colors: ${result.stats.colors.map((entry) => `${entry.color} ×${entry.count} in ${entry.frames} frame(s)`).join(", ")}`);
  }
  return `${lines.join("\n")}\n`;
}

async function createIfMissing(filePath: string): Promise<void> {
  try {
    await openDocumentFile(filePath);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("File not found")) {
      await createDocumentFile(filePath);
      return;
    }
    throw error;
  }
}

await main();
