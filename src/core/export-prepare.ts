import { embedFrameImages } from "./images.js";
import { documentFontFiles, measureFrameTexts } from "./text-measure.js";
import type { Frame } from "./types.js";

export interface PreparedFrame {
  frame: Frame;
  /** Document-local fonts to load into resvg next to system fonts. */
  fontFiles: string[];
}

/** Copy of the frame ready for resvg: images embedded, text measured with the fonts export will use. */
export async function prepareFrameForExport(
  frame: Frame,
  documentPath?: string,
  extraRoots: string[] = [],
): Promise<PreparedFrame> {
  const prepared = documentPath ? await embedFrameImages(frame, documentPath, extraRoots) : structuredClone(frame);
  const fontFiles = await documentFontFiles(documentPath, extraRoots);
  measureFrameTexts(prepared, fontFiles);
  return { frame: prepared, fontFiles };
}
