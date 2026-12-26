import { expect, test } from "vitest";
import { COPY } from "../src/editor/copy";
import { ja } from "../src/editor/copy-ja";

test("empty tabs are named Home in English and Japanese", () => {
  expect(COPY.startTab).toBe("Home");
  expect(ja.startTab).toBe("Home");
});
