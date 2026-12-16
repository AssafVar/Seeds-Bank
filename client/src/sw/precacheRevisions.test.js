import crypto from "crypto";
import fs from "fs";
import path from "path";
import { EXTRA_PRECACHE } from "./precacheRevisions";

const PUBLIC = path.join(__dirname, "../../public");
const hashOf = (file) => crypto.createHash("sha256").update(fs.readFileSync(path.join(PUBLIC, file))).digest("hex").slice(0, 16);

describe("hand-precached public files", () => {
  it.each(EXTRA_PRECACHE)("revision of $url matches the file content", ({ url, revision }) => {
    expect(revision).toBe(hashOf(url.slice(1)));
  });

  it("never precaches the kill switch or anything else by accident", () => {
    expect(EXTRA_PRECACHE.map((e) => e.url).sort()).toEqual(["/offline.html", "/offline.js"]);
  });
});
