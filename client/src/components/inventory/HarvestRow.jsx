import React from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import FormHelperText from "@mui/material/FormHelperText";
import InputAdornment from "@mui/material/InputAdornment";
import Paper from "@mui/material/Paper";
import TableCell from "@mui/material/TableCell";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";
import WarningAmberOutlinedIcon from "@mui/icons-material/WarningAmberOutlined";
import { parentLabel, shortDate } from "../../libs/seeds";

const num = { textAlign: "right", fontVariantNumeric: "tabular-nums" };

// The message under a field: error, warning or a calm hint. Icon plus text, never colour alone.
function Message({ state, zero, onLatest, busy }) {
  if (state?.kind === "error") {
    return <FormHelperText error role="alert" sx={{ display: "flex", gap: 0.5, alignItems: "center", mx: 0 }}><ErrorOutlineIcon fontSize="inherit" aria-hidden="true" />{state.message}</FormHelperText>;
  }
  if (state?.kind === "changed" || state?.kind === "gone") {
    return (
      <Box sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }}>
        <Typography variant="caption" role="alert" sx={{ display: "flex", gap: 0.5, alignItems: "center" }} color="warning.main">
          <WarningAmberOutlinedIcon fontSize="inherit" aria-hidden="true" />
          {state.kind === "gone" ? "This lot was removed elsewhere." : "Changed elsewhere. Your number was not saved."}
        </Typography>
        {state.kind === "changed" && <Button size="small" onClick={onLatest} disabled={busy} sx={{ minHeight: 44 }}>Use latest</Button>}
      </Box>
    );
  }
  if (state?.kind === "saved") {
    return <Typography variant="caption" sx={{ display: "flex", gap: 0.5, alignItems: "center" }}><CheckCircleOutlineIcon fontSize="inherit" aria-hidden="true" />Saved</Typography>;
  }
  if (zero) return <FormHelperText sx={{ mx: 0 }}>0 means this lot has no seed.</FormHelperText>;
  return null;
}

// One uncounted lot, or a selfed pollination with no lot yet. A card on a phone, a table row on a desktop.
export default function HarvestRow({ row, id, phone, value, state, busy, inputRef, onChange, onKeyDown, onLatest }) {
  const tag = parentLabel(row);
  const disabled = busy || state?.kind === "gone";
  const invalid = state?.kind === "error";
  const zero = value.trim() === "0";
  const harvested = row.harvestedOn ? `Harvested ${shortDate(row.harvestedOn)}` : "Not harvested";
  const field = (
    <TextField
      id={id}
      inputRef={inputRef}
      label={phone ? "Seeds counted" : undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
      disabled={disabled}
      error={invalid}
      autoComplete="off"
      inputProps={{ inputMode: "numeric", enterKeyHint: "next", "aria-invalid": invalid, "aria-label": phone ? undefined : `Seeds counted for ${tag}`, style: phone ? undefined : { textAlign: "right", fontVariantNumeric: "tabular-nums" } }}
      InputProps={{
        endAdornment: phone ? <InputAdornment position="end">seeds</InputAdornment> : undefined,
        sx: { height: phone ? 52 : 44, fontSize: phone ? 24 : 16 },
      }}
      sx={{ width: phone ? "100%" : 120 }}
    />
  );

  if (!phone) {
    return (
      <TableRow hover sx={{ height: 56, "& .MuiTableCell-root": { py: 0.75 } }}>
        <TableCell component="th" scope="row" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>
          {tag}
          {row.isSelf && <Typography component="span" variant="caption" color="text.secondary">{" · selfed"}</Typography>}
          {!row.isSelf && row.father && <Typography component="span" variant="caption" color="text.secondary">{" · cross"}</Typography>}
        </TableCell>
        <TableCell>{shortDate(row.pollinatedOn)}</TableCell>
        <TableCell>{row.harvestedOn ? shortDate(row.harvestedOn) : "Not harvested"}</TableCell>
        <TableCell sx={num}>{field}</TableCell>
        <TableCell><Message state={state} zero={zero} onLatest={onLatest} busy={busy} /></TableCell>
      </TableRow>
    );
  }
  return (
    <Paper component="li" variant="outlined" sx={{ borderRadius: 3, p: 1.5, listStyle: "none", display: "grid", gap: 1, minWidth: 0 }}>
      <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>
        {tag}
        {row.isSelf && <Typography component="span" variant="caption" color="text.secondary">{" · selfed"}</Typography>}
        {!row.isSelf && row.father && <Typography component="span" variant="caption" color="text.secondary">{" · cross"}</Typography>}
      </Typography>
      <Typography variant="caption" color="text.secondary">{`Pollinated ${shortDate(row.pollinatedOn)} · ${harvested}`}</Typography>
      {field}
      <Message state={state} zero={zero} onLatest={onLatest} busy={busy} />
    </Paper>
  );
}
