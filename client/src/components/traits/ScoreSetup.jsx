import React, { useMemo, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Checkbox from "@mui/material/Checkbox";
import CircularProgress from "@mui/material/CircularProgress";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormHelperText from "@mui/material/FormHelperText";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import StatusSlot from "../offline/StatusSlot";
import StorageBlockedAlert from "../offline/StorageBlockedAlert";
import { getPlants } from "../../services/serverCalls";
import { localToday } from "../../libs/observations";
import { MAX_SESSION_PLANTS, PLANT_PAGE_SIZE, plural, scopeParams, withoutValue } from "../../libs/scoring";
import { typeName } from "../../libs/traits";

// A big radio-style card: the whole card is the tap target.
function Choice({ checked, onSelect, title, detail }) {
  return (
    <ButtonBase
      role="radio"
      aria-checked={checked}
      onClick={onSelect}
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-start",
        textAlign: "left",
        gap: 1.5,
        minHeight: 52,
        px: 1.5,
        py: 1,
        borderRadius: 2,
        border: 2,
        borderColor: checked ? "primary.main" : "divider",
        bgcolor: checked ? "action.selected" : "background.paper",
      }}
    >
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography component="div" sx={{ fontWeight: 700 }}>{title}</Typography>
        {detail && <Typography component="div" variant="body2" color="text.secondary">{detail}</Typography>}
      </Box>
    </ButtonBase>
  );
}

// Loads every page of the chosen set, up to the session cap.
async function loadAllPlants(userId, projectId, scope) {
  const items = [];
  let page = 1;
  for (;;) {
    const result = await getPlants(userId, projectId, { ...scopeParams(scope), page, pageSize: PLANT_PAGE_SIZE });
    const batch = result?.items ?? [];
    items.push(...batch);
    if (items.length >= MAX_SESSION_PLANTS || batch.length === 0 || items.length >= (result?.totalCount ?? 0)) break;
    page += 1;
  }
  return items.slice(0, MAX_SESSION_PLANTS);
}

// Step 1 of a scoring session: pick one trait, which plants and the date.
export default function ScoreSetup({ userId, projectId, traits, lines, initialLineId, backTo, onStart }) {
  const activeTraits = useMemo(() => traits.filter((t) => !t.archived), [traits]);
  const populations = useMemo(
    () => lines.flatMap((l) => (l.populations ?? []).map((p) => ({ ...p, lineName: l.name }))).filter((p) => p.plantCount > 0),
    [lines]
  );
  const linesWithPlants = useMemo(() => lines.filter((l) => l.plantCount > 0), [lines]);
  const [traitId, setTraitId] = useState(activeTraits[0]?.id ?? null);
  const [kind, setKind] = useState(initialLineId && linesWithPlants.some((l) => l.id === initialLineId) ? "line" : "all");
  const [lineId, setLineId] = useState(initialLineId && linesWithPlants.some((l) => l.id === initialLineId) ? String(initialLineId) : "");
  const [populationId, setPopulationId] = useState("");
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [date, setDate] = useState(localToday());
  const [auto, setAuto] = useState(true);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");

  const trait = activeTraits.find((t) => t.id === traitId) ?? null;
  const quick = trait && ["scale", "category", "boolean"].includes(trait.type);
  const totalPlants = lines.reduce((n, l) => n + (l.plantCount ?? 0), 0);
  const count =
    kind === "line" ? linesWithPlants.find((l) => String(l.id) === lineId)?.plantCount ?? 0
      : kind === "population" ? populations.find((p) => String(p.id) === populationId)?.plantCount ?? 0
        : totalPlants;
  const showCount = kind === "all" || (kind === "line" && lineId) || (kind === "population" && populationId);

  const start = async () => {
    const next = {};
    if (!trait) next.trait = "Pick a trait.";
    if (kind === "line" && !lineId) next.scope = "Pick a line.";
    if (kind === "population" && !populationId) next.scope = "Pick a population.";
    if (!date) next.date = "Pick a date.";
    else if (date > localToday()) next.date = "The date cannot be in the future.";
    setErrors(next);
    if (Object.keys(next).length) return;
    const scope = { kind, id: kind === "line" ? Number(lineId) : kind === "population" ? Number(populationId) : null };
    setLoading(true);
    setLoadError("");
    try {
      let plants = await loadAllPlants(userId, projectId, scope);
      if (onlyMissing) plants = withoutValue(plants, trait.id);
      if (plants.length === 0) {
        setErrors({ scope: onlyMissing ? `Every plant here already has a ${trait.name} value. Untick "Only plants with no value yet" to score them again.` : "There are no plants in this choice." });
        return;
      }
      onStart({ trait, plants, date, auto: quick ? auto : false, capped: count > MAX_SESSION_PLANTS && !onlyMissing });
    } catch (err) {
      setLoadError("Could not load the plants. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Box component="form" noValidate onSubmit={(e) => { e.preventDefault(); start(); }} sx={{ maxWidth: 560, display: "flex", flexDirection: "column", gap: 2.5 }}>
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h6" component="h1">Score plants</Typography>
          <Typography variant="body2" color="text.secondary">
            Record one trait for many plants, one after another. Each value is saved as you go.
          </Typography>
        </Box>
        <StatusSlot />
      </Box>
      <StorageBlockedAlert />

      <Box component="div" role="radiogroup" aria-label="Trait to score" sx={{ display: "grid", gap: 1 }}>
        <Typography component="div" sx={{ fontWeight: 700 }}>1. Trait</Typography>
        {activeTraits.length === 0 ? (
          <Alert severity="info" action={<Button color="inherit" component={RouterLink} to={`/app/projects/${projectId}/traits`} sx={{ minHeight: 44 }}>Open Traits</Button>}>
            No traits yet. Add a trait in the Traits tab first.
          </Alert>
        ) : (
          activeTraits.map((t) => (
            <Choice
              key={t.id}
              checked={t.id === traitId}
              onSelect={() => setTraitId(t.id)}
              title={t.name}
              detail={`${typeName(t.type)}${t.unit ? ` · ${t.unit}` : ""}`}
            />
          ))
        )}
        {errors.trait && <FormHelperText error role="alert">{errors.trait}</FormHelperText>}
      </Box>

      <Box component="div" role="radiogroup" aria-label="Which plants" sx={{ display: "grid", gap: 1 }}>
        <Typography component="div" sx={{ fontWeight: 700 }}>2. Plants</Typography>
        <Choice checked={kind === "all"} onSelect={() => setKind("all")} title="All plants" detail={plural(totalPlants, "plant")} />
        <Choice checked={kind === "line"} onSelect={() => setKind("line")} title="One line" detail="Every plant in a line" />
        {kind === "line" && (
          <TextField select label="Line" value={lineId} onChange={(e) => setLineId(e.target.value)} error={Boolean(errors.scope)} sx={{ "& .MuiInputBase-root": { minHeight: 48 } }}>
            {linesWithPlants.map((l) => (
              <MenuItem key={l.id} value={String(l.id)} sx={{ minHeight: 44 }}>{`${l.name} (${plural(l.plantCount, "plant")})`}</MenuItem>
            ))}
          </TextField>
        )}
        <Choice checked={kind === "population"} onSelect={() => setKind("population")} title="One population" detail="Plants of one generation in one place" />
        {kind === "population" && (
          <TextField select label="Population" value={populationId} onChange={(e) => setPopulationId(e.target.value)} error={Boolean(errors.scope)} sx={{ "& .MuiInputBase-root": { minHeight: 48 } }}>
            {populations.map((p) => (
              <MenuItem key={p.id} value={String(p.id)} sx={{ minHeight: 44 }}>{`${p.lineName} · ${p.label} (${plural(p.plantCount, "plant")})`}</MenuItem>
            ))}
          </TextField>
        )}
        {errors.scope && <FormHelperText error role="alert">{errors.scope}</FormHelperText>}
        <FormControlLabel
          control={<Checkbox checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} sx={{ p: 1.25 }} />}
          label="Only plants with no value yet for this trait"
          sx={{ minHeight: 44, m: 0 }}
        />
        {count > MAX_SESSION_PLANTS && !onlyMissing && (
          <Alert severity="info">{`A session scores up to ${MAX_SESSION_PLANTS} plants. Only the first ${MAX_SESSION_PLANTS} of ${count} will be used. Pick a line or population to narrow it.`}</Alert>
        )}
      </Box>

      <TextField
        label="3. Date"
        type="date"
        value={date}
        onChange={(e) => setDate(e.target.value)}
        error={Boolean(errors.date)}
        helperText={errors.date || "Every value in this session is dated this day."}
        InputLabelProps={{ shrink: true }}
        inputProps={{ max: localToday(), "aria-invalid": Boolean(errors.date) }}
        sx={{ maxWidth: 240, "& .MuiInputBase-root": { minHeight: 48 } }}
      />

      {quick && (
        <FormControlLabel
          control={<Checkbox checked={auto} onChange={(e) => setAuto(e.target.checked)} sx={{ p: 1.25 }} />}
          label="Tap a value to save it and move to the next plant"
          sx={{ minHeight: 44, m: 0, alignItems: "center" }}
        />
      )}

      {loadError && (
        <Alert severity="error" role="alert" action={<Button color="inherit" onClick={start} sx={{ minHeight: 44 }}>Retry</Button>}>
          {loadError}
        </Alert>
      )}

      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
        <Button
          type="submit"
          variant="contained"
          size="large"
          disabled={loading || activeTraits.length === 0}
          startIcon={loading ? <CircularProgress size={18} color="inherit" /> : <PlayArrowIcon />}
          sx={{ minHeight: 48 }}
        >
          {loading ? "Loading plants" : showCount && !onlyMissing ? `Start with ${plural(Math.min(count, MAX_SESSION_PLANTS), "plant")}` : "Start"}
        </Button>
        <Button component={RouterLink} to={backTo} size="large" sx={{ minHeight: 48 }}>Cancel</Button>
      </Box>
    </Box>
  );
}
