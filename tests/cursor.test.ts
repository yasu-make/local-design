import { describe, expect, it } from "vitest";
import {
  editorCursor,
  resizeCursor,
  rotateCursor,
  snapDegrees,
  type CursorInput,
  type ResizeHandleId,
} from "../src/editor/cursor.js";

const idle: CursorInput = {
  tool: "select",
  spaceDown: false,
  hover: { type: "empty" },
  interaction: null,
};

function cursor(patch: Partial<CursorInput>): string {
  return editorCursor({ ...idle, ...patch });
}

const HANDLES: ResizeHandleId[] = ["n", "ne", "e", "se", "s", "sw", "w", "nw"];

describe("resizeCursor", () => {
  it("maps unrotated handles to the four standard resize cursors", () => {
    expect(resizeCursor("n", 0)).toBe("ns-resize");
    expect(resizeCursor("s", 0)).toBe("ns-resize");
    expect(resizeCursor("e", 0)).toBe("ew-resize");
    expect(resizeCursor("w", 0)).toBe("ew-resize");
    expect(resizeCursor("ne", 0)).toBe("nesw-resize");
    expect(resizeCursor("sw", 0)).toBe("nesw-resize");
    expect(resizeCursor("se", 0)).toBe("nwse-resize");
    expect(resizeCursor("nw", 0)).toBe("nwse-resize");
  });

  it("rotates handle cursors with the node at 0/45/90/135 deg", () => {
    const expected: Record<number, Record<ResizeHandleId, string>> = {
      0: {
        n: "ns-resize",
        ne: "nesw-resize",
        e: "ew-resize",
        se: "nwse-resize",
        s: "ns-resize",
        sw: "nesw-resize",
        w: "ew-resize",
        nw: "nwse-resize",
      },
      45: {
        n: "nesw-resize",
        ne: "ew-resize",
        e: "nwse-resize",
        se: "ns-resize",
        s: "nesw-resize",
        sw: "ew-resize",
        w: "nwse-resize",
        nw: "ns-resize",
      },
      90: {
        n: "ew-resize",
        ne: "nwse-resize",
        e: "ns-resize",
        se: "nesw-resize",
        s: "ew-resize",
        sw: "nwse-resize",
        w: "ns-resize",
        nw: "nesw-resize",
      },
      135: {
        n: "nwse-resize",
        ne: "ns-resize",
        e: "nesw-resize",
        se: "ew-resize",
        s: "nwse-resize",
        sw: "ns-resize",
        w: "nesw-resize",
        nw: "ew-resize",
      },
    };

    for (const rotation of [0, 45, 90, 135]) {
      for (const handle of HANDLES) {
        expect(resizeCursor(handle, rotation), `${handle} at ${rotation}deg`).toBe(
          expected[rotation][handle],
        );
        expect(
          cursor({
            hover: { type: "resize", handle, rotation, locked: false },
          }),
          `editorCursor ${handle} at ${rotation}deg`,
        ).toBe(expected[rotation][handle]);
      }
    }
  });

  it("wraps negative and >180 rotations onto the same four cursors", () => {
    expect(resizeCursor("n", -45)).toBe("nwse-resize");
    expect(resizeCursor("n", 180)).toBe("ns-resize");
    expect(resizeCursor("n", 405)).toBe("nesw-resize");
  });
});

describe("rotateCursor", () => {
  it("returns a custom SVG cursor with a 12,12 hotspot", () => {
    const value = rotateCursor(0);
    expect(value.startsWith("url(")).toBe(true);
    expect(value).toContain("12 12");
    expect(value).toContain("data:image/svg+xml");
    expect(value.endsWith(", default")).toBe(true);
  });

  it("orients the icon in 45 degree steps", () => {
    expect(rotateCursor(40)).toBe(rotateCursor(45));
    expect(rotateCursor(0)).not.toBe(rotateCursor(45));
    expect(snapDegrees(40, 45)).toBe(45);
    expect(snapDegrees(-10, 45)).toBe(0);
  });
});

describe("editorCursor", () => {
  it("uses default on empty canvas and over a selectable node in select tool", () => {
    expect(cursor({})).toBe("default");
    expect(cursor({ hover: { type: "node", locked: false } })).toBe("default");
  });

  it("keeps default while moving a node", () => {
    expect(
      cursor({
        hover: { type: "empty" },
        interaction: { type: "move" },
      }),
    ).toBe("default");
  });

  it("shows not-allowed only for locked nodes and their handles", () => {
    expect(cursor({ hover: { type: "node", locked: true } })).toBe("not-allowed");
    expect(
      cursor({
        hover: { type: "resize", handle: "se", rotation: 0, locked: true },
      }),
    ).toBe("not-allowed");
    expect(cursor({ hover: { type: "rotate", rotation: 0, locked: true } })).toBe("not-allowed");
  });

  it("uses a rotate cursor over the rotate handle", () => {
    const value = cursor({ hover: { type: "rotate", rotation: 90, locked: false } });
    expect(value).toBe(rotateCursor(90));
    expect(value.startsWith("url(")).toBe(true);
  });

  it("uses grab while Space is held and grabbing while panning", () => {
    expect(cursor({ spaceDown: true })).toBe("grab");
    expect(cursor({ spaceDown: true, hover: { type: "node", locked: false } })).toBe("grab");
    expect(cursor({ spaceDown: true, interaction: { type: "pan" } })).toBe("grabbing");
    expect(cursor({ interaction: { type: "pan" } })).toBe("grabbing");
  });

  it("uses crosshair for drawing tools on empty canvas", () => {
    expect(cursor({ tool: "rect" })).toBe("crosshair");
    expect(cursor({ tool: "ellipse" })).toBe("crosshair");
    expect(cursor({ tool: "line" })).toBe("crosshair");
    expect(cursor({ tool: "path" })).toBe("crosshair");
    expect(cursor({ tool: "image" })).toBe("crosshair");
  });

  it("uses text cursor for the text tool", () => {
    expect(cursor({ tool: "text" })).toBe("text");
    expect(cursor({ tool: "text", hover: { type: "node", locked: false } })).toBe("text");
  });

  it("marks path-close and existing path anchors", () => {
    expect(
      cursor({
        tool: "path",
        hover: { type: "path-anchor", index: 0, closePath: true },
      }),
    ).toBe("pointer");
    expect(
      cursor({
        tool: "path",
        hover: { type: "path-anchor", index: 1, closePath: false },
      }),
    ).toBe("move");
  });

  it("freezes the interaction cursor even when hover leaves the handle", () => {
    expect(
      cursor({
        hover: { type: "empty" },
        interaction: { type: "resize", handle: "se", rotation: 0 },
      }),
    ).toBe("nwse-resize");
    expect(
      cursor({
        hover: { type: "empty" },
        interaction: { type: "resize", handle: "n", rotation: 45 },
      }),
    ).toBe("nesw-resize");
    expect(
      cursor({
        tool: "rect",
        hover: { type: "node", locked: false },
        interaction: { type: "draw", tool: "rect" },
      }),
    ).toBe("crosshair");
    expect(
      cursor({
        spaceDown: true,
        hover: { type: "empty" },
        interaction: { type: "rotate", rotation: 0 },
      }),
    ).toBe(rotateCursor(0));
    expect(cursor({ interaction: { type: "path-drag" } })).toBe("crosshair");
  });
});
