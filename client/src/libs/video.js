// Turns an admin-entered video link into an embed URL. Only https links to
// YouTube or Vimeo with a well-formed id are embedded; anything else returns
// null and nothing renders. The value lands in an <iframe src>, so passing an
// unknown URL through (e.g. javascript: or data:) would be stored XSS. The
// server applies the same allowlist when the link is saved.
const YOUTUBE_ID = /^[\w-]{6,20}$/;
const VIMEO_ID = /^\d{1,12}$/;

export const getEmbedUrl = (url) => {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;

  const host = parsed.hostname.replace(/^www\./, "");
  let youtubeId = null;
  if (host === "youtube.com") {
    youtubeId = parsed.pathname === "/watch" ? parsed.searchParams.get("v") : null;
  } else if (host === "youtu.be") {
    youtubeId = parsed.pathname.slice(1);
  }
  if (youtubeId !== null) {
    return YOUTUBE_ID.test(youtubeId) ? `https://www.youtube-nocookie.com/embed/${youtubeId}` : null;
  }

  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const vimeoId = parsed.pathname.replace(/^\/(video\/)?/, "");
    return VIMEO_ID.test(vimeoId) ? `https://player.vimeo.com/video/${vimeoId}` : null;
  }
  return null;
};
