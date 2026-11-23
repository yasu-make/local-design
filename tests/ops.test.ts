import { describe, expect, it } from "vitest";
import { firstFrame } from "../src/core/document.js";
import {
  addFrameOp,
  addNodesOp,
  createDocumentFile,
  deleteFrameOp,
  openDocumentFile,
  updateFrameOp,
  updateNodesOp,
} from "../src/core/ops.js";
import { tempFile, TINY_RED_PNG } from "./helpers.js";

describe("ops validation", () => {
  it("does not write an image node without src", async () => {
    const file = await tempFile("image-src.design.json");
    await createDocumentFile(file, "Check");
    await expect(addNodesOp(file, [{ type: "image" }])).rejects.toThrow(/src/);
    const doc = await openDocumentFile(file);
    expect(firstFrame(doc).children).toHaveLength(0);
  });

  it("does not persist an invalid patch", async () => {
    const file = await tempFile("patch-invalid.design.json");
    await createDocumentFile(file, "Check");
    const created = await addNodesOp(file, [
      { type: "rect", fill: "#000000", x: 8, y: 8, width: 10, height: 10 },
    ]);
    await expect(updateNodesOp(file, [{ id: created.ids[0].id, patch: { fill: "red" } }])).rejects.toThrow(
      /color|Invalid design document/,
    );
    const loaded = await openDocumentFile(file);
    const node = firstFrame(loaded).children[0];
    expect(node.type).toBe("rect");
    if (node.type !== "rect") throw new Error("expected rect");
    expect(node.fill).toBe("#000000");
  });

  it("accepts a valid image src", async () => {
    const file = await tempFile("image-ok.design.json");
    await createDocumentFile(file, "Check");
    const created = await addNodesOp(
      file,
      [{ type: "image", src: TINY_RED_PNG, width: 16, height: 16 }],
      undefined,
      "full",
    );
    expect(created.nodes?.[0]?.type).toBe("image");
  });
});

describe("frame ops", () => {
  it("adds, renames, and refuses to delete the last frame", async () => {
    const file = await tempFile("frames.design.json");
    await createDocumentFile(file, "Frames");
    const first = firstFrame(await openDocumentFile(file));
    const added = await addFrameOp(file, { name: "Frame 2", x: 840, y: 0 });
    expect(added.name).toBe("Frame 2");
    const renamed = await updateFrameOp(file, added.id, { name: "Banner" });
    expect(renamed.name).toBe("Banner");
    await deleteFrameOp(file, added.id);
    const leftover = await openDocumentFile(file);
    expect(leftover.pages[0].frames).toHaveLength(1);
    await expect(deleteFrameOp(file, first.id)).rejects.toThrow(/last frame/);
  });
});
