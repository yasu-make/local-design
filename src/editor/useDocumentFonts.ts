import { useEffect } from "react";
import { fetchDocumentFont, fetchDocumentFonts } from "./api";

/**
 * Loads the document's own fonts (the .ttf/.otf files export uses) into the page, so text set in
 * them looks the same in the editor as in PNG/SVG export. Fonts installed on the computer need
 * nothing: the browser already has them. Removed again when another file opens.
 */
export function useDocumentFonts(filePath: string | null): void {
  useEffect(() => {
    if (!filePath) return;
    const added: FontFace[] = [];
    let stale = false;
    void fetchDocumentFonts(filePath)
      .then((faces) => {
        const bytes = new Map<number, Promise<ArrayBuffer>>();
        return Promise.all(
          faces.map(async (face) => {
            if (!bytes.has(face.index)) bytes.set(face.index, fetchDocumentFont(filePath, face.index));
            const style = { weight: String(face.weight), style: face.style };
            const font = await new FontFace(face.family, await bytes.get(face.index)!, style).load();
            if (stale) return;
            document.fonts.add(font);
            added.push(font);
          }),
        );
      })
      .catch((error: unknown) => console.warn("local-design: document fonts not loaded", error));
    return () => {
      stale = true;
      for (const font of added) document.fonts.delete(font);
    };
  }, [filePath]);
}
