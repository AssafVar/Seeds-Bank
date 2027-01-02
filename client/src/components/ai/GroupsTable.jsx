import React from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import CheckBoxIcon from "@mui/icons-material/CheckBox";
import CheckBoxOutlineBlankIcon from "@mui/icons-material/CheckBoxOutlineBlank";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { UNSURE } from "../../libs/aiGroups";
import { plantsWord } from "../../libs/aiPopulation";
import { focusRing } from "../../styles/offlineStyle";
import { DecisionCounts, LessReliable } from "./GroupParts.jsx";

// The groups as a table (mockup B, desktop): a row per group, a column per trait. A column name switches grouping
// by that trait; a group's name opens its plants under the row. `children` is what the open group shows.
export default function GroupsTable({ data, shown, chosenIds, openKey, onToggleTrait, onOpen, children }) {
  const rows = [...shown, ...(data.unsure.plantCount > 0 ? [{ ...data.unsure, key: UNSURE }] : [])];
  const max = Math.max(1, ...rows.map((g) => g.plantCount));
  const name = (g, i) => (g.key === UNSURE ? "Unsure" : g.isOther ? "Other small groups" : `Group ${i + 1}`);
  return (
    <TableContainer sx={{ border: 1, borderColor: "divider", borderRadius: 2, bgcolor: "background.paper" }}>
      <Table size="small" aria-label="Groups">
        <TableHead>
          <TableRow>
            <TableCell>Group</TableCell>
            {data.traits.map((t) => {
              const on = chosenIds.includes(t.id);
              return (
                <TableCell key={t.id}>
                  <Button
                    size="small"
                    color="inherit"
                    aria-pressed={on}
                    aria-label={`Group by ${t.name}${t.lessReliable ? ", less reliable" : ""}`}
                    onClick={() => onToggleTrait(t.id)}
                    startIcon={on ? <CheckBoxIcon color="primary" /> : <CheckBoxOutlineBlankIcon />}
                    sx={{ minHeight: 44, textAlign: "left", ...focusRing }}
                  >
                    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>{t.name}{t.lessReliable && <LessReliable />}</Box>
                  </Button>
                </TableCell>
              );
            })}
            <TableCell>Plants</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((g, i) => {
            const open = openKey === g.key;
            return (
              <React.Fragment key={g.key}>
                <TableRow hover onClick={() => onOpen(open ? null : g.key)} sx={{ cursor: "pointer" }}>
                  <TableCell component="th" scope="row">
                    <Button
                      data-group={g.key}
                      color="inherit"
                      aria-expanded={open}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpen(open ? null : g.key);
                      }}
                      endIcon={open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
                      sx={{ minHeight: 44, fontWeight: 700, textAlign: "left", ...focusRing }}
                    >
                      {name(g, i)}
                    </Button>
                    <Box><DecisionCounts counts={g.decisionCounts} /></Box>
                  </TableCell>
                  {data.traits.map((t) => {
                    const label = (g.values ?? []).find((v) => v.traitId === t.id)?.label;
                    return <TableCell key={t.id} sx={{ color: label ? "text.primary" : "text.secondary", overflowWrap: "anywhere" }}>{label ?? "–"}</TableCell>;
                  })}
                  <TableCell sx={{ minWidth: 120 }}>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>{plantsWord(g.plantCount)}</Typography>
                    <Box aria-hidden="true" sx={{ height: 6, borderRadius: 3, bgcolor: "action.hover", mt: 0.5 }}>
                      <Box sx={{ height: "100%", borderRadius: 3, bgcolor: "primary.main", width: `${Math.round((g.plantCount / max) * 100)}%` }} />
                    </Box>
                  </TableCell>
                </TableRow>
                {open && (
                  <TableRow>
                    <TableCell colSpan={data.traits.length + 2} sx={{ p: 2, bgcolor: "action.hover" }}>{children}</TableCell>
                  </TableRow>
                )}
              </React.Fragment>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
