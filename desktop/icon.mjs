import { Resvg } from "@resvg/resvg-js";
import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Icon Composer renders the static artwork once for builds on every OS.
export async function buildIcon(dir, platform) {
  const image = await readFile(new URL("./icon.png", import.meta.url));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
    <image width="1024" height="1024" href="data:image/png;base64,${image.toString("base64")}"/>
  </svg>`;
  const png = width => new Resvg(svg, { fitTo: { mode: "width", value: width } }).render().asPng();
  const base = path.join(dir, "desktop", "icon");
  if (platform === "linux") {
    await writeFile(base + ".png", png(512));
    return undefined;
  }
  if (platform === "win32") {
    const data = png(256);
    const header = Buffer.from([0,0,1,0,1,0, 0,0,0,0,1,0,32,0, 0,0,0,0, 22,0,0,0]);
    header.writeUInt32LE(data.length, 14);
    await writeFile(base + ".ico", Buffer.concat([header, data]));
    return base + ".ico";
  }
  function chunk(type, bytes) {
    const header = Buffer.alloc(8);
    header.write(type);
    header.writeUInt32BE(bytes.length + 8, 4);
    return Buffer.concat([header, bytes]);
  }
  const sizes = { icp4: 16, icp5: 32, icp6: 64, ic07: 128, ic08: 256, ic09: 512, ic10: 1024 };
  const icons = Object.entries(sizes).map(([type, width]) => chunk(type, png(width)));
  await writeFile(base + ".icns", chunk("icns", Buffer.concat(icons)));
  // Packager compiles the .icon into Assets.car and retains ICNS for older Macs.
  if (Number(os.release().split(".")[0]) >= 25) {
    return [path.resolve("desktop/Local Design.icon"), base + ".icns"];
  }
  return base + ".icns";
}
