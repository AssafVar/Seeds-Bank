import { getEmbedUrl } from "./video";

describe("getEmbedUrl", () => {
  it("converts a youtube.com watch URL to a privacy-enhanced embed URL", () => {
    expect(getEmbedUrl("https://www.youtube.com/watch?v=abc123")).toBe("https://www.youtube-nocookie.com/embed/abc123");
  });

  it("converts a youtu.be short URL to an embed URL", () => {
    expect(getEmbedUrl("https://youtu.be/abc123")).toBe("https://www.youtube-nocookie.com/embed/abc123");
  });

  it("converts a vimeo.com URL to an embed URL", () => {
    expect(getEmbedUrl("https://vimeo.com/12345")).toBe("https://player.vimeo.com/video/12345");
  });

  it("accepts a player.vimeo.com link and strips a leading www.", () => {
    expect(getEmbedUrl("https://player.vimeo.com/video/12345")).toBe("https://player.vimeo.com/video/12345");
    expect(getEmbedUrl("https://www.vimeo.com/12345")).toBe("https://player.vimeo.com/video/12345");
  });

  it.each([
    ["a youtube.com link with no v parameter", "https://www.youtube.com/somepage"],
    ["an unrecognized host", "https://example.com/video/1"],
    ["a string that isn't a URL", "not-a-url"],
    ["a javascript: URL", ["javascript", "alert(1)"].join(":")],
    ["a data: URL", "data:text/html,<script>alert(1)</script>"],
    ["plain http", "http://www.youtube.com/watch?v=abc123"],
    ["a look-alike host", "https://youtube.com.evil.example/watch?v=abc123"],
    ["a YouTube id with odd characters", "https://youtu.be/abc%22onload"],
    ["a non-numeric Vimeo id", "https://vimeo.com/abc"],
  ])("returns null for %s", (_, url) => {
    expect(getEmbedUrl(url)).toBeNull();
  });
});
