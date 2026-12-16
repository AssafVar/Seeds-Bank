import React, { forwardRef, useRef } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import PhotoLibraryOutlinedIcon from "@mui/icons-material/PhotoLibraryOutlined";
import { TILE } from "../../styles/photoStyle";

const hiddenInput = { display: "none" };

// The way a picture is chosen. One hidden file input and the control that opens it:
//   variant "tile"      the dashed 96 px square in the strip
//   variant "primary"   the big camera button of the empty state on a phone
//   variant "outlined"  "Add a photo" on a desktop
//   variant "text"      "Choose from library"
// `capture` opens the camera directly (one shot); without it the file chooser opens and
// `multiple` lets several be picked. `onOpen` runs when the control opens the picker (the Score session notes which
// plant it was for); `onDisabledTap` when a full control is tapped. Do not pass `onClick` through the rest props: it would replace the opener.
// aria-disabled (not `disabled`) keeps a full control focusable so it can explain itself.
const PhotoAddButton = forwardRef(function PhotoAddButton(
  { variant = "tile", label, ariaLabel, capture = false, multiple = true, disabled = false, onFiles, onOpen, onDisabledTap, icon, inputTestId, ...rest },
  ref
) {
  const input = useRef(null);
  const Icon = icon ?? (variant === "text" ? PhotoLibraryOutlinedIcon : PhotoCameraOutlinedIcon);
  const open = () => {
    if (disabled) {
      onDisabledTap?.();
      return;
    }
    onOpen?.();
    input.current?.click();
  };
  const onChange = (e) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length) onFiles(files);
  };
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        {...(capture ? { capture: "environment" } : { multiple })}
        onChange={onChange}
        style={hiddenInput}
        tabIndex={-1}
        aria-hidden="true"
        data-testid={inputTestId}
      />
      {variant === "tile" ? (
        <Box
          component="button"
          type="button"
          ref={ref}
          onClick={open}
          aria-label={ariaLabel ?? label}
          aria-disabled={disabled || undefined}
          data-photo-add=""
          sx={{
            width: TILE,
            height: TILE,
            borderRadius: 3,
            border: 2,
            borderStyle: "dashed",
            borderColor: disabled ? "divider" : "primary.main",
            bgcolor: "transparent",
            color: disabled ? "text.disabled" : "primary.main",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 0.5,
            cursor: disabled ? "default" : "pointer",
            font: "inherit",
            fontSize: 13,
            fontWeight: 600,
            "&:focus-visible": { outline: "2px solid", outlineColor: (t) => t.palette.primary.main, outlineOffset: 2 },
          }}
          {...rest}
        >
          <Icon sx={{ fontSize: 28 }} aria-hidden="true" />
          {label}
        </Box>
      ) : (
        <Button
          ref={ref}
          onClick={open}
          aria-label={ariaLabel}
          aria-disabled={disabled || undefined}
          variant={variant === "primary" ? "contained" : variant === "outlined" ? "outlined" : "text"}
          startIcon={<Icon />}
          fullWidth={variant === "primary"}
          sx={{ minHeight: variant === "primary" ? 56 : 44 }}
          {...rest}
        >
          {label}
        </Button>
      )}
    </>
  );
});

export default PhotoAddButton;
