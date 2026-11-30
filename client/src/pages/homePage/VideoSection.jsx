import React from "react";
import Box from "@mui/material/Box";
import { getEmbedUrl } from "../../libs/video";

// The admin-edited video slot. Nothing renders without a link, or when the
// link isn't an allowed YouTube/Vimeo URL (see libs/video.js).
function VideoSection({ videoUrl }) {
  const src = videoUrl ? getEmbedUrl(videoUrl) : null;
  if (!src) return null;
  return (
    <Box sx={{ position: "relative", pt: "56.25%", borderRadius: 1, overflow: "hidden", border: "1px solid var(--color-divider)" }}>
      <iframe
        src={src}
        title="Seeds Bank video"
        loading="lazy"
        allowFullScreen
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
        style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", border: 0 }}
      />
    </Box>
  );
}

export default VideoSection;
