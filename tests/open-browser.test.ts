import { describe, expect, it } from "vitest";
import { browserOpenCommand } from "../src/server/open-browser.js";

const url = "http://127.0.0.1:4173/?file=C%3A%5CUsers%5Ca%20b%5Cx.design.json&a=1";

describe("browserOpenCommand", () => {
  it("uses open on macOS", () => {
    expect(browserOpenCommand(url, "darwin")).toEqual({ command: "open", args: [url] });
  });

  it("uses rundll32 on Windows and passes the URL as one untouched argument", () => {
    expect(browserOpenCommand(url, "win32")).toEqual({
      command: "rundll32",
      args: ["url.dll,FileProtocolHandler", url],
    });
  });

  it("uses xdg-open elsewhere", () => {
    expect(browserOpenCommand(url, "linux")).toEqual({ command: "xdg-open", args: [url] });
    expect(browserOpenCommand(url, "freebsd")).toEqual({ command: "xdg-open", args: [url] });
  });
});
