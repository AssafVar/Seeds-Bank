import fs from "fs";
import path from "path";

const PUBLIC = path.join(__dirname, "../../public");
const manifest = JSON.parse(fs.readFileSync(path.join(PUBLIC, "manifest.json"), "utf8"));

// A PNG stores its size at bytes 16..24 of the file.
const pngSize = (file) => {
  const buf = fs.readFileSync(file);
  return `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`;
};

describe("web app manifest", () => {
  it("is installable: start url, scope, standalone, 192 and 512 icons, one maskable", () => {
    expect(manifest).toMatchObject({ id: "/", scope: "/", start_url: "/app", display: "standalone" });
    const sizes = manifest.icons.map((i) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(manifest.icons.filter((i) => i.purpose === "maskable")).toHaveLength(1);
  });

  it("every icon file exists with the size it claims", () => {
    manifest.icons.forEach((icon) => {
      expect(pngSize(path.join(PUBLIC, icon.src))).toBe(icon.sizes);
    });
    expect(pngSize(path.join(PUBLIC, "apple-touch-icon.png"))).toBe("180x180");
  });

  it("index.html links the manifest and the 180px apple icon", () => {
    const html = fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8");
    expect(html).toContain("apple-touch-icon.png");
    expect(html).toContain('rel="manifest"');
    expect(html).toContain("apple-mobile-web-app-capable");
  });
});
