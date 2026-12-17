import React, { useId } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import useNeedsSignalAction from "../../hooks/useNeedsSignalAction";
import { dimmedButtonSx, needsSignalCaptionSx } from "../../styles/offlineStyle";

// A Button for an action that needs the network (create, save, confirm, delete,
// sign in). Online it is a plain MUI Button. With no signal it is dimmed and
// aria-disabled (still focusable, so a person using a keyboard or screen reader
// can learn why), a "Needs signal" caption sits under it and is part of its
// accessible description, and a tap or Enter shows a Toast and runs nothing.
// In a row of buttons, give the main one the caption and pass caption={false}
// to the others with aria-describedby set to the main one's `captionId`.
// A button that is natively disabled for another reason (form not valid, busy)
// stays natively disabled and shows no caption.
// The button is never wrapped or remounted when signal changes, so focus stays.
const NeedsSignalButton = React.forwardRef(function NeedsSignalButton({ onClick, disabled, sx, caption = true, captionId: captionIdProp, needsSignalMessage, ...rest }, ref) {
  const { offline, blockedTap } = useNeedsSignalAction(needsSignalMessage);
  const ownId = useId();
  const captionId = captionIdProp ?? ownId;
  const blocked = offline && !disabled;
  return (
    <>
      <Button
        ref={ref}
        {...rest}
        disabled={disabled}
        aria-disabled={blocked ? "true" : undefined}
        aria-describedby={blocked && caption ? [rest["aria-describedby"], captionId].filter(Boolean).join(" ") : rest["aria-describedby"]}
        onClick={(event) => {
          if (blockedTap(event)) return;
          onClick?.(event);
        }}
        sx={[blocked && dimmedButtonSx, ...(Array.isArray(sx) ? sx : [sx])]}
      />
      {blocked && caption && (
        <Box id={captionId} component="span" sx={needsSignalCaptionSx}>
          <CloudOffOutlinedIcon sx={{ fontSize: 14 }} aria-hidden="true" />
          Needs signal
        </Box>
      )}
    </>
  );
});

export default NeedsSignalButton;
