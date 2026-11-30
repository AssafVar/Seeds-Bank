import React from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { cardBodySx } from "../../styles/publicStyle";

// The admin-edited gallery slot: the uploaded photos with their captions.
function GallerySection({ images }) {
  if (images.length === 0) {
    return (
      <Box sx={{ ...cardBodySx, color: "text.secondary" }}>
        <InfoOutlinedIcon />
        <Typography>No photos yet.</Typography>
      </Box>
    );
  }
  return (
    <Box
      component="ul"
      aria-label="Gallery"
      sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.5, gridTemplateColumns: { xs: "repeat(2, 1fr)", md: "repeat(4, 1fr)" } }}
    >
      {images.map((image) => (
        <Box component="li" key={image.id} sx={{ m: 0 }}>
          <Box
            component="img"
            src={image.url}
            alt={image.caption || "Gallery photo"}
            loading="lazy"
            sx={{ display: "block", width: "100%", aspectRatio: "4 / 3", objectFit: "cover", borderRadius: 1, border: "1px solid var(--color-divider)" }}
          />
          {image.caption && (
            <Typography color="text.secondary" sx={{ fontSize: "0.82rem", mt: 0.5 }}>{image.caption}</Typography>
          )}
        </Box>
      ))}
    </Box>
  );
}

export default GallerySection;
