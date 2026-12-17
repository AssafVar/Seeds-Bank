import React, { useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import Alert from "@mui/material/Alert";
import CheckIcon from "@mui/icons-material/Check";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import LinkOffOutlinedIcon from "@mui/icons-material/LinkOffOutlined";
import LinkOutlinedIcon from "@mui/icons-material/LinkOutlined";
import { addedAt, dayMonth, formatBytes, todayLocal } from "../../libs/photos";
import { InlineSpinner } from "../common/Spinner.jsx";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

export const CAPTION_MAX = 200;
const COUNTER_FROM = 160;

// The details under (phone) or beside (desktop) the picture: trait link, date, caption,
// Save and Cancel, and what the server knows about the file. Nothing saves while typing.
export default function PhotoDetails({ photo, form, onForm, traits, dirty, saving, savedNote, error, dateError, isCover, onSave, onCancel, onUnlink, onDelete, showDelete, linkRef }) {
  const [picking, setPicking] = useState(false);
  const active = traits.filter((t) => !t.archived);
  const linked = form.traitId == null ? null : traits.find((t) => t.id === form.traitId) ?? { id: form.traitId, name: "Linked trait", archived: false };
  const chipText = linked ? (linked.archived ? `${linked.name} (archived)` : `${linked.name}, ${dayMonth(form.takenOn)}`) : "";

  return (
    <Box component="form" noValidate onSubmit={(e) => { e.preventDefault(); if (dirty && !saving) onSave(); }} sx={{ display: "grid", gap: 2, p: 2, alignContent: "start", minWidth: 0 }}>
      {error && <Alert severity="error" role="alert">{error}</Alert>}

      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", minHeight: 44 }}>
        {linked ? (
          <>
            <Chip icon={<LinkOutlinedIcon />} label={chipText} variant="outlined" sx={{ maxWidth: "100%", height: 32 }} />
            <Button ref={linkRef} startIcon={<LinkOffOutlinedIcon />} onClick={onUnlink} disabled={saving} sx={{ minHeight: 44 }}>Unlink</Button>
          </>
        ) : picking ? (
          <TextField
            select
            size="small"
            label="Trait"
            value=""
            onChange={(e) => {
              setPicking(false);
              onForm({ ...form, traitId: e.target.value === "" ? null : Number(e.target.value) });
            }}
            sx={{ minWidth: 200, "& .MuiInputBase-root": { minHeight: 44 } }}
            SelectProps={{ displayEmpty: true, autoFocus: true }}
          >
            <MenuItem value="" sx={{ minHeight: 44 }}>None</MenuItem>
            {active.map((t) => (
              <MenuItem key={t.id} value={t.id} sx={{ minHeight: 44 }}>{t.name}</MenuItem>
            ))}
          </TextField>
        ) : (
          <Button ref={linkRef} startIcon={<LinkOutlinedIcon />} onClick={() => setPicking(true)} disabled={saving} sx={{ minHeight: 44 }}>Link to a trait</Button>
        )}
      </Box>

      <TextField
        type="date"
        label="Date taken"
        required
        value={form.takenOn}
        onChange={(e) => onForm({ ...form, takenOn: e.target.value })}
        error={Boolean(dateError)}
        helperText={dateError || undefined}
        InputLabelProps={{ shrink: true }}
        inputProps={{ max: todayLocal() }}
        sx={{ "& .MuiInputBase-root": { minHeight: 44 } }}
      />
      <TextField
        label="Caption"
        placeholder="What does this show?"
        multiline
        minRows={2}
        value={form.caption}
        onChange={(e) => onForm({ ...form, caption: e.target.value })}
        inputProps={{ maxLength: CAPTION_MAX }}
        helperText={form.caption.length >= COUNTER_FROM ? `${form.caption.length} / ${CAPTION_MAX}` : undefined}
      />

      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <NeedsSignalButton type="submit" variant="contained" disabled={!dirty || saving} sx={{ minHeight: 44, minWidth: 96 }}>
          {saving ? <InlineSpinner size={20} /> : "Save"}
        </NeedsSignalButton>
        <Button onClick={onCancel} disabled={!dirty || saving} sx={{ minHeight: 44 }}>Cancel</Button>
        {savedNote && (
          <Typography component="span" role="status" variant="body2" color="text.secondary" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
            <CheckIcon fontSize="small" aria-hidden="true" />
            Saved
          </Typography>
        )}
        <Box sx={{ flex: 1 }} />
        {showDelete && (
          <Button color="error" startIcon={<DeleteOutlineIcon />} onClick={onDelete} sx={{ minHeight: 44 }}>Delete photo</Button>
        )}
      </Box>

      {isCover && <Typography variant="body2">This is the cover photo.</Typography>}
      <Typography variant="caption" color="text.secondary" sx={{ fontSize: 12 }}>
        {`Added ${addedAt(photo.createdAt)} · ${photo.width} x ${photo.height} · ${formatBytes(photo.bytes)}`}
      </Typography>
    </Box>
  );
}
