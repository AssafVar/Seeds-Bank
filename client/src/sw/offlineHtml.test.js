import fs from "fs";
import path from "path";

const html = fs.readFileSync(path.join(__dirname, "../../public/offline.html"), "utf8");

describe("offline.html", () => {
  it("uses system colours only, no hex values, no inline script", () => {
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(html).not.toMatch(/\brgb\(|\bhsl\(/);
    expect(html).toMatch(/Canvas/);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/);
  });

  it("has the agreed copy and a 44px Try again button", () => {
    expect(html).toContain("Seeds-Bank isn't ready yet");
    expect(html).toContain("Open it once with signal. After that, prepared projects work without signal.");
    expect(html).toContain("Try again");
    expect(html).toMatch(/min-height:\s*44px/);
  });
});
