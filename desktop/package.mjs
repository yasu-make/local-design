import { buildIcon } from "./icon.mjs";
import { packager } from "@electron/packager";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile, readdir } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const all = process.argv.includes("--all");
const targets = all ? [["darwin", "arm64"], ["win32", "x64"], ["linux", "x64"]] : [[process.platform, process.arch]];
const electronVersion = JSON.parse(await readFile("node_modules/electron/package.json")).version;

for (const [platform, arch] of targets) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "local-design-package-"));
  try {
    for (const source of ["dist", "desktop/main.mjs", "desktop/preload.cjs", "fonts", "package.json", "package-lock.json", "LICENSE", "THIRD_PARTY_NOTICES.md"]) {
      await cp(source, path.join(dir, source), { recursive: true });
    }
    // Install native resvg for the target, never copy the host's development dependencies.
    execFileSync(process.execPath, [process.env.npm_execpath, "ci", "--omit=dev", "--ignore-scripts",
      "--no-audit", "--no-fund", "--prefer-offline", "--os=" + platform, "--cpu=" + arch], { cwd: dir, stdio: "inherit" });
    const native = await readdir(path.join(dir, "node_modules/@resvg"));
    if (!native.some(name => name.startsWith(`resvg-js-${platform}-${arch}`))) throw Error("Missing target resvg");
    const pkg = JSON.parse(await readFile("package.json"));
    pkg.main = "desktop/main.mjs";
    delete pkg.devDependencies;
    delete pkg.scripts;
    delete pkg.bin;
    await writeFile(path.join(dir, "package.json"), JSON.stringify(pkg));
    const [output] = await packager({
      icon: await buildIcon(dir, platform),
      dir, platform, arch, electronVersion, out: "artifacts", overwrite: true, prune: false,
      name: "Local Design", appBundleId: "dev.local-design.desktop", asar: false,
      extendInfo: { CFBundleDocumentTypes: [{
        CFBundleTypeName: "Local Design document", CFBundleTypeExtensions: ["design.json"],
        CFBundleTypeRole: "Editor", LSHandlerRank: "Alternate",
      }] },
    });
    if (platform === "darwin") {
      const bundle = path.join(output, "Local Design.app");
      execFileSync("codesign", ["--force", "--deep", "--sign", "-", bundle], { stdio: "inherit" });
      execFileSync("codesign", ["--verify", "--deep", "--strict", bundle], { stdio: "inherit" });
    }
    console.log(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
