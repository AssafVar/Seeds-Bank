import {
  MAX_AUTO_RETRIES, PhotoPrepareError, UPLOAD_ERRORS, addedAt, dayMonth, describeUploadError, fitWithin, formatBytes, imageKind,
  monthDay, photoAlt, photoCountLabel, newPhotoId, prepareImage, sortPhotos, summarizePhotos, todayLocal,
} from "./photos";

const file = (name, type, size = 100) => {
  const f = new File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
};
const axiosError = (status, data, headers = {}) => ({ response: { status, data, headers } });

describe("fitWithin", () => {
  it("scales the long edge down to 1600 and keeps the shape", () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: 1600 });
  });
  it("never upscales", () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(1600, 1600)).toEqual({ width: 1600, height: 1600 });
  });
});

describe("imageKind", () => {
  it("reads the type, then the extension when the type is empty", () => {
    expect(imageKind(file("a.jpg", "image/jpeg"))).toBe("jpeg");
    expect(imageKind(file("a.PNG", ""))).toBe("png");
    expect(imageKind(file("a.heif", ""))).toBe("heic");
    expect(imageKind(file("a.webp", "image/webp"))).toBe("webp");
  });
  it("refuses GIF, SVG and PDF", () => {
    expect(imageKind(file("a.gif", "image/gif"))).toBeNull();
    expect(imageKind(file("a.svg", "image/svg+xml"))).toBeNull();
    expect(imageKind(file("a.pdf", ""))).toBeNull();
  });
});

describe("describeUploadError", () => {
  const cases = [
    ["invalid_image", axiosError(400, { code: "invalid_image" }), "Not a photo", "That file is not a photo the app can use. Try a different picture.", false],
    ["image_too_large", axiosError(400, { code: "image_too_large" }), "Too many pixels", "That picture is too large (over 24 megapixels). Choose a smaller one.", false],
    ["file_too_large code", axiosError(400, { code: "file_too_large" }), "Too big", "That picture is over 8 MB even after shrinking. Choose a smaller one.", false],
    ["413 without a code", axiosError(413, {}), "Too big", "That picture is over 8 MB even after shrinking. Choose a smaller one.", false],
    ["photo_limit", axiosError(400, { code: "photo_limit" }), "Plant is full", "This plant already has 5 photos. Delete one to add another.", false],
    ["quota_exceeded", axiosError(400, { code: "quota_exceeded" }), "Project is full", "This project has reached its limit of 2,000 photos. Delete photos you no longer need.", false],
    ["account_photo_limit", axiosError(400, { code: "account_photo_limit" }), "Account is full", "Your account has reached its limit of 10,000 photos. Delete photos you no longer need.", false],
    ["uploads_disabled", axiosError(503, { code: "uploads_disabled" }), "Paused", "Photo uploads are switched off right now. Your picture is kept here. Try again later.", true],
    ["photo_id_conflict", axiosError(409, { code: "photo_id_conflict" }), "Failed", "Something went wrong saving that photo. Try again.", true],
    ["network", { message: "Network Error" }, "No signal", "No connection. Your picture is kept here. Retry when you have signal.", true],
    ["403", axiosError(403, undefined), "Plant gone", "This plant no longer exists.", false],
    ["404", axiosError(404, undefined), "Plant gone", "This plant no longer exists.", false],
  ];
  it.each(cases)("%s: short text, message and Retry", (name, err, short, message, retry) => {
    const info = describeUploadError(err);
    expect(info.short).toBe(short);
    expect(info.message).toBe(message);
    expect(info.retry).toBe(retry);
  });

  // Deliberate change (PR 7e QA): a bare 500 is no longer "Failed" at once. The dev proxy answers 500 while the
  // API restarts, so it waits and retries like the gateway codes (capped, then it asks the person).
  it.each([500, 502, 503, 504])("a bare %s from a gateway or restarting server waits and retries like image_busy", (status) => {
    const info = describeUploadError(axiosError(status, "<html>Bad gateway</html>"));
    expect(info).toEqual(expect.objectContaining({ key: "image_busy", auto: true, retry: true }));
  });

  it("image_busy is automatic and honours Retry-After, with the exhausted copy for later", () => {
    const info = describeUploadError(axiosError(503, { code: "image_busy" }, { "retry-after": "7" }));
    expect(info).toMatchObject({ short: "Busy", message: "The server is busy processing pictures. Trying again in a moment.", exhausted: "The server is still busy. Try again in a minute.", auto: true, delayMs: 7000 });
    expect(describeUploadError(axiosError(503, { code: "image_busy" })).delayMs).toBe(5000);
  });
  it("upload_in_progress waits 2 s by default", () => {
    const info = describeUploadError(axiosError(429, { code: "upload_in_progress" }));
    expect(info).toMatchObject({ short: "Waiting", message: "Another photo is still being processed. Yours is next.", exhausted: "Still busy. Try again in a minute.", auto: true, delayMs: 2000 });
  });
  it("any other 429 (no code in the body) is the rate limit and counts the seconds", () => {
    const info = describeUploadError(axiosError(429, { message: "Too many" }, { "retry-after": "12" }));
    expect(info).toMatchObject({ short: "Slow down", message: "You are sending photos faster than allowed. Continuing in 12 seconds.", auto: true, delayMs: 12000 });
  });
  it("a lost connection backs off 4, 10 and 20 seconds", () => {
    expect([0, 1, 2, 3].map((n) => describeUploadError({ message: "x" }, n).delayMs)).toEqual([4000, 10000, 20000, 20000]);
  });
  it("client-side failures carry their own copy", () => {
    expect(describeUploadError(new PhotoPrepareError("heic_unsupported")).message).toMatch(/Most Compatible/);
    expect(describeUploadError(new PhotoPrepareError("unsupported_type"))).toMatchObject({ short: "Not a photo", message: "Use a JPEG, PNG or WebP photo.", retry: false });
    expect(describeUploadError(new PhotoPrepareError("cannot_read"))).toMatchObject({ short: "Can't read", retry: false });
  });
  it("has a copy for every row of the table", () => {
    expect(Object.keys(UPLOAD_ERRORS)).toEqual(expect.arrayContaining(["invalid_image", "image_busy", "upload_in_progress", "uploads_disabled", "network"]));
    expect(MAX_AUTO_RETRIES).toBe(3);
  });
});

describe("lists and labels", () => {
  it("sorts oldest first, ties by id, and names the cover", () => {
    const list = [
      { photoId: "b", createdAt: "2026-12-12T10:00:00Z" },
      { photoId: "a", createdAt: "2026-12-12T10:00:00Z" },
      { photoId: "c", createdAt: "2026-12-11T10:00:00Z" },
    ];
    expect(sortPhotos(list).map((p) => p.photoId)).toEqual(["c", "a", "b"]);
    expect(summarizePhotos(list)).toEqual({ photoCount: 3, coverPhotoId: "c" });
    expect(summarizePhotos([])).toEqual({ photoCount: 0, coverPhotoId: null });
  });
  it("words the alt text, dates, sizes and counts", () => {
    expect(photoAlt("A-014", 1, 3, { takenOn: "2026-09-12", caption: "weak leaves" })).toBe("Plant A-014, photo 2 of 3, 12 Sep: weak leaves");
    expect(photoAlt("A-014", 0, 1, { takenOn: "2026-09-12", caption: null })).toBe("Plant A-014, photo 1 of 1, 12 Sep");
    expect(dayMonth("2026-12-12")).toBe("12 Dec");
    expect(monthDay("2026-12-12")).toBe("Dec 12");
    expect(todayLocal(new Date(2026, 0, 5))).toBe("2026-01-05");
    expect(formatBytes(380 * 1024)).toBe("380 KB");
    expect(formatBytes(2.5 * 1024 * 1024)).toBe("2.5 MB");
    expect(photoCountLabel(1)).toBe("1 photo");
    expect(photoCountLabel(3)).toBe("3 photos");
    expect(addedAt("2026-12-12T09:41:00")).toMatch(/^Dec 12, 09:41$/);
  });
});

describe("prepareImage", () => {
  let canvas;
  beforeEach(() => {
    canvas = { width: 0, height: 0, getContext: () => ({ drawImage: jest.fn() }), toBlob: jest.fn((cb, type, q) => cb(new Blob(["j".repeat(q === 0.8 ? 100 : 50)], { type })) ) };
    jest.spyOn(document, "createElement").mockImplementation((tag) => (tag === "canvas" ? canvas : Document.prototype.createElement.call(document, tag)));
    global.createImageBitmap = jest.fn().mockResolvedValue({ width: 4000, height: 3000, close: jest.fn() });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete global.createImageBitmap;
  });

  it("refuses an unsupported type before any work", async () => {
    await expect(prepareImage(file("a.gif", "image/gif"))).rejects.toMatchObject({ code: "unsupported_type" });
    expect(global.createImageBitmap).not.toHaveBeenCalled();
  });
  it("decodes with the camera rotation, scales to 1600 and writes a JPEG at 0.8", async () => {
    const out = await prepareImage(file("a.jpg", "image/jpeg"));
    expect(global.createImageBitmap).toHaveBeenCalledWith(expect.any(File), { imageOrientation: "from-image" });
    expect(out).toMatchObject({ width: 1600, height: 1200 });
    expect(canvas.toBlob).toHaveBeenCalledTimes(1);
    expect(canvas.toBlob.mock.calls[0].slice(1)).toEqual(["image/jpeg", 0.8]);
  });
  it("encodes once more at 0.6 when the first result is over 1.5 MB", async () => {
    canvas.toBlob = jest.fn((cb, type, q) => cb({ size: q === 0.8 ? 2 * 1024 * 1024 : 400 * 1024 }));
    const out = await prepareImage(file("a.png", "image/png"));
    expect(canvas.toBlob.mock.calls.map((c) => c[2])).toEqual([0.8, 0.6]);
    expect(out.blob.size).toBe(400 * 1024);
  });
  it("says HEIC cannot be opened when the browser cannot decode it", async () => {
    global.createImageBitmap.mockRejectedValue(new Error("nope"));
    await expect(prepareImage(file("a.heic", "image/heic"))).rejects.toMatchObject({ code: "heic_unsupported" });
  });
  it("never sends the original when decoding fails: it would carry the camera's location", async () => {
    global.createImageBitmap.mockRejectedValue(new Error("nope"));
    await expect(prepareImage(file("a.jpg", "image/jpeg", 1000))).rejects.toMatchObject({ code: "cannot_read" });
    await expect(prepareImage(file("b.jpg", "image/jpeg", 9 * 1024 * 1024))).rejects.toMatchObject({ code: "cannot_read" });
  });
  it("tries the decode a second time before giving up", async () => {
    global.createImageBitmap.mockRejectedValueOnce(new Error("memory")).mockResolvedValueOnce({ width: 800, height: 600, close: jest.fn() });
    await expect(prepareImage(file("a.jpg", "image/jpeg"))).resolves.toMatchObject({ width: 800, height: 600 });
    expect(global.createImageBitmap).toHaveBeenCalledTimes(2);
  });
  it("refuses a file over 40 MB before decoding, with its own words", async () => {
    await expect(prepareImage(file("a.jpg", "image/jpeg", 41 * 1024 * 1024))).rejects.toMatchObject({ code: "input_too_large" });
    expect(global.createImageBitmap).not.toHaveBeenCalled();
    expect(UPLOAD_ERRORS.input_too_large.message).toMatch(/over 40 MB/);
  });
});

describe("newPhotoId", () => {
  it("makes a version 4 id even without crypto.randomUUID", () => {
    const original = Object.getOwnPropertyDescriptor(window, "crypto");
    Object.defineProperty(window, "crypto", { value: undefined, configurable: true });
    try {
      const a = newPhotoId();
      expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(newPhotoId()).not.toBe(a);
    } finally {
      if (original) Object.defineProperty(window, "crypto", original);
      else delete window.crypto;
    }
  });
});
