import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { firstFrame } from "../src/core/document.js";
import { prepareFrameForExport } from "../src/core/export-prepare.js";
import { fontCatalog } from "../src/core/font-catalog.js";
import { loadDocumentFile } from "../src/core/io.js";
import { exportFramePngResult } from "../src/core/png.js";
import { exportWarnings } from "../src/core/text-warnings.js";
import { ROOT } from "./helpers.js";

vi.mock("../src/core/font-catalog.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/core/font-catalog.js")>();
  return { ...actual, fontCatalog: vi.fn(actual.fontCatalog) };
});

describe("Inter-only text", () => {
  it("is measured, drawn, and checked without reading system fonts", async () => {
    const doc = await loadDocumentFile(path.join(ROOT, "fixtures/inter-text.design.json"));
    const { frame, fontFiles } = await prepareFrameForExport(firstFrame(doc));
    exportFramePngResult(frame, { fontFiles });
    exportWarnings(frame, fontFiles);
    expect(fontCatalog).not.toHaveBeenCalled();
    expect(JSON.stringify(frame)).not.toContain('"runs"');
    // Any other family does read them (the spy is live).
    const text = frame.children.find((node) => node.type === "text")!;
    exportWarnings({ ...frame, children: [{ ...text, fontFamily: "Menlo" }] }, fontFiles);
    expect(fontCatalog).toHaveBeenCalled();
  });
});
