import { describe, expect, it } from "vitest";
import { scrubDelta, scrubMove, scrubValue } from "../src/editor/scrub.js";

const PLAIN = { shiftKey: false, altKey: false };
const SHIFT = { shiftKey: true, altKey: false };
const ALT = { shiftKey: false, altKey: true };

describe("number field scrub", () => {
  it("moves one step per pixel, ×10 with Shift and ×0.1 with Alt", () => {
    expect(scrubMove(40, 50, PLAIN, { step: 1 })).toBe(90);
    expect(scrubMove(40, 5, SHIFT, { step: 1 })).toBe(90);
    expect(scrubValue(scrubMove(40, 50, ALT, { step: 1 }), ALT, { step: 1 })).toBe(45);
    expect(scrubMove(40, -50, PLAIN, { step: 1 })).toBe(-10);
  });

  it("keeps the value in range, so turning back moves it at once", () => {
    const range = { step: 1, min: 0, max: 100 };
    const past = scrubMove(90, 40, PLAIN, range);
    expect(past).toBe(100);
    expect(scrubMove(past, -5, PLAIN, range)).toBe(95);
    expect(scrubMove(3, -10, PLAIN, { step: 1, min: 0 })).toBe(0);
  });

  it("rounds to the digits of the step in use", () => {
    expect(scrubValue(1.2345, PLAIN, { step: 1 })).toBe(1);
    expect(scrubValue(1.2345, ALT, { step: 1 })).toBe(1.2);
    expect(scrubValue(1.2345, PLAIN, { step: 0.05 })).toBe(1.23);
    expect(scrubValue(1.2346, ALT, { step: 0.05 })).toBe(1.235);
    // Many small moves do not leave float noise.
    let raw = 0;
    for (let i = 0; i < 7; i += 1) raw = scrubMove(raw, 1, PLAIN, { step: 0.05 });
    expect(scrubValue(raw, PLAIN, { step: 0.05 })).toBe(0.35);
  });

  it("rounding stays in range", () => {
    expect(scrubValue(0.6, PLAIN, { step: 1, max: 0.6 })).toBe(0.6);
    expect(scrubValue(0.4, PLAIN, { step: 1, min: 0.5 })).toBe(0.5);
  });
});

describe("scrub under the pointer lock", () => {
  it("follows clientX without the lock and movementX with it", () => {
    expect(scrubDelta({ clientX: 120, movementX: 7 }, 100, false)).toBe(20);
    expect(scrubDelta({ clientX: 120, movementX: 7 }, 100, true)).toBe(7);
  });

  it("adds moves before and after the lock once each, and keeps going where the cursor would stop", () => {
    // Press at 100; 10 px before the lock comes; then the cursor stays at 110 (the window edge) and only movementX moves.
    const events = [
      { clientX: 104, movementX: 4, locked: false },
      { clientX: 110, movementX: 6, locked: false },
      { clientX: 110, movementX: 5, locked: true },
      { clientX: 110, movementX: 5, locked: true },
      { clientX: 110, movementX: -3, locked: true },
    ];
    let raw = 0;
    let lastX = 100;
    const seen: number[] = [];
    for (const event of events) {
      raw = scrubMove(raw, scrubDelta(event, lastX, event.locked), PLAIN, { step: 1 });
      lastX = event.clientX;
      seen.push(raw);
    }
    expect(seen).toEqual([4, 10, 15, 20, 17]);
  });
});
