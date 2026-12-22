import React, { useEffect, useMemo, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Checkbox from "@mui/material/Checkbox";
import CircularProgress from "@mui/material/CircularProgress";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import DownloadForOfflineOutlinedIcon from "@mui/icons-material/DownloadForOfflineOutlined";
import SyncIcon from "@mui/icons-material/Sync";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormHelperText from "@mui/material/FormHelperText";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import StatusSlot from "../offline/StatusSlot";
import StorageBlockedAlert from "../offline/StorageBlockedAlert";
import UseOfflineSection, { RemovedNotices } from "../offline/UseOfflineSection";
import useNeedsSignalAction from "../../hooks/useNeedsSignalAction";
import useOfflineBundles from "../../hooks/useOfflineBundles";
import useOfflineData from "../../hooks/useOfflineData";
import { bundleKey } from "../../libs/offlineBundles";
import { tappedTime } from "../../libs/syncState";
import { sessionFromBundle } from "../../libs/bundleScoring";
import { dimmedButtonSx, focusRing, needsSignalCaptionSx } from "../../styles/offlineStyle";
import { getPlants } from "../../services/serverCalls";
import { localToday } from "../../libs/observations";
import { MAX_SESSION_PLANTS, PLANT_PAGE_SIZE, plural, scopeParams, withoutValue } from "../../libs/scoring";
import { typeName } from "../../libs/traits";

// A big radio-style card: the whole card is the tap target.
function Choice({ checked, onSelect, title, detail, unavailable = false, describedBy }) {
  return (
    <ButtonBase
      role="radio"
      aria-checked={checked}
      aria-disabled={unavailable ? "true" : undefined}
      aria-describedby={describedBy}
      onClick={unavailable ? undefined : onSelect}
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
        ...(unavailable && { opacity: 0.6, cursor: "default" }),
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
//   copyMode            no live project data: the plants and traits come from copies saved on the
//                       phone (offline, or the login ran out). Only a prepared population can start.
//   initialPopulationId preselects "One population" (the Score button on the offline Home)
//   projectName         for the saved copy's label
export default function ScoreSetup({ userId, projectId, projectName = "", traits, lines, initialLineId, initialPopulationId = null, copyMode = false, backTo, onStart }) {
  const bundles = useOfflineBundles();
  const { items: waitingItems } = useOfflineData();
  const { offline, blockedTap } = useNeedsSignalAction("Needs signal. This population is not ready for offline.");
  const limited = copyMode || offline;
  const needsSignIn = copyMode && !offline; // the login ran out but there is signal
  const activeTraits = useMemo(() => traits.filter((t) => !t.archived), [traits]);
  const populations = useMemo(
    () => lines.flatMap((l) => (l.populations ?? []).map((p) => ({ ...p, lineName: l.name }))).filter((p) => p.plantCount > 0),
    [lines]
  );
  const linesWithPlants = useMemo(() => lines.filter((l) => l.plantCount > 0), [lines]);
  const [traitId, setTraitId] = useState(activeTraits[0]?.id ?? null);
  const initialPopulation = initialPopulationId && populations.some((p) => p.id === Number(initialPopulationId)) ? String(initialPopulationId) : "";
  const [kind, setKind] = useState(
    initialPopulation || limited ? "population" : initialLineId && linesWithPlants.some((l) => l.id === initialLineId) ? "line" : "all"
  );
  const [lineId, setLineId] = useState(initialLineId && linesWithPlants.some((l) => l.id === initialLineId) ? String(initialLineId) : "");
  const [populationId, setPopulationId] = useState(initialPopulation || (limited && populations.filter((p) => bundles.find(projectId, p.id)).length === 1 ? String(populations.find((p) => bundles.find(projectId, p.id)).id) : copyMode && populations.length === 1 ? String(populations[0].id) : ""));
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [date, setDate] = useState(localToday());
  const [auto, setAuto] = useState(true);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  // The plants could not be asked for because there was no answer at all (no signal): a calm note, not a red alert.
  const [needsSignalNote, setNeedsSignalNote] = useState(false);

  const trait = activeTraits.find((t) => t.id === traitId) ?? null;
  const quick = trait && ["scale", "category", "boolean"].includes(trait.type);
  const totalPlants = lines.reduce((n, l) => n + (l.plantCount ?? 0), 0);
  const count =
    kind === "line" ? linesWithPlants.find((l) => String(l.id) === lineId)?.plantCount ?? 0
      : kind === "population" ? populations.find((p) => String(p.id) === populationId)?.plantCount ?? 0
        : totalPlants;
  const showCount = kind === "all" || (kind === "line" && lineId) || (kind === "population" && populationId);

  // The copies are read after the first render: with one prepared population and nothing picked yet, pick it.
  const readyIds = populations.filter((p) => bundles.find(projectId, p.id)).map((p) => String(p.id));
  const onlyReady = limited && readyIds.length === 1 ? readyIds[0] : "";
  useEffect(() => {
    if (onlyReady && !populationId && kind === "population") setPopulationId(onlyReady);
  }, [onlyReady, populationId, kind]);

  const hasCopy = (id) => Boolean(bundles.find(projectId, id));
  // One line under each population: what is on this phone for it.
  const statusFor = (p) => {
    const job = bundles.jobs[bundleKey(projectId, p.id)];
    const entry = bundles.find(projectId, p.id);
    if (job?.status === "preparing") return { icon: "sync", text: `Preparing, ${job.total ? Math.round((job.done / job.total) * 100) : 0}%` };
    if (entry) return { icon: "ok", text: `Ready offline, saved ${tappedTime(entry.savedAt)}` };
    if (limited) return { icon: "off", text: "Not ready for offline." };
    if (job?.status === "failed") return { icon: "off", text: "Could not prepare. Try again below." };
    return { icon: "none", text: "Not available offline" };
  };
  const statusLine = (status) => (
    <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 0.5, color: "text.secondary", fontSize: 13 }}>
      {status.icon === "ok" && <CheckCircleOutlineIcon aria-hidden="true" sx={{ fontSize: 16, color: "primary.main" }} />}
      {status.icon === "sync" && <SyncIcon aria-hidden="true" sx={{ fontSize: 16 }} />}
      {status.icon === "off" && <CloudOffOutlinedIcon aria-hidden="true" sx={{ fontSize: 16 }} />}
      {status.icon === "none" && <DownloadForOfflineOutlinedIcon aria-hidden="true" sx={{ fontSize: 16 }} />}
      <span>{status.text}</span>
    </Box>
  );
  const selectedEntry = kind === "population" && populationId ? bundles.find(projectId, populationId) : null;
  // With no signal only a prepared population can start.
  const startBlocked = limited && !(kind === "population" && populationId && selectedEntry);
  const copyCaptionEntry = limited ? selectedEntry ?? (copyMode ? bundles.forProject(projectId)[0] : null) : null;
  const populationsInScope = () => {
    if (kind === "population") return [Number(populationId)];
    const ls = kind === "line" ? lines.filter((l) => String(l.id) === lineId) : lines;
    return ls.flatMap((l) => (l.populations ?? []).map((p) => p.id));
  };

  const startFromCopy = async () => {
    const bundle = await bundles.getBundle(projectId, Number(populationId));
    if (!bundle) {
      setErrors({ scope: "This population is not ready for offline." });
      return;
    }
    const res = sessionFromBundle({ bundle, traitId, onlyMissing, waitingItems, projectId });
    if (res.error) {
      setLoadError("This trait is not in the copy saved on this phone. Update the copy when you have signal.");
      return;
    }
    if (res.plants.length === 0) {
      setErrors({ scope: onlyMissing ? `Every plant here already has a ${res.trait.name} value. Untick "Only plants with no value yet" to score them again.` : "There are no plants in this choice." });
      return;
    }
    await bundles.touch(projectId, Number(populationId));
    onStart({ trait: res.trait, plants: res.plants, date, auto: ["scale", "category", "boolean"].includes(res.trait.type) ? auto : false, capped: res.capped });
  };

  const start = async () => {
    if (startBlocked) {
      if (!blockedTap({ preventDefault() {}, stopPropagation() {} })) setErrors({ scope: "This population is not ready for offline." });
      return;
    }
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
    setNeedsSignalNote(false);
    try {
      if (limited) {
        await startFromCopy();
        return;
      }
      let plants = await loadAllPlants(userId, projectId, scope);
      if (onlyMissing) plants = withoutValue(plants, trait.id);
      if (plants.length === 0) {
        setErrors({ scope: onlyMissing ? `Every plant here already has a ${trait.name} value. Untick "Only plants with no value yet" to score them again.` : "There are no plants in this choice." });
        return;
      }
      // Opening a copy counts as using it (the 30 day clock starts again).
      populationsInScope().filter(hasCopy).forEach((id) => bundles.touch(projectId, id).catch(() => {}));
      onStart({ trait, plants, date, auto: quick ? auto : false, capped: count > MAX_SESSION_PLANTS && !onlyMissing });
    } catch (err) {
      if (!err?.response) setNeedsSignalNote(true);
      else setLoadError("Could not load the plants. Check your connection and try again.");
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
          {copyCaptionEntry && (
            <Typography variant="body2" color="text.secondary">{`Using the copy saved ${tappedTime(copyCaptionEntry.savedAt)}.`}</Typography>
          )}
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
        <Choice checked={kind === "all"} onSelect={() => setKind("all")} title="All plants" detail={limited ? (needsSignIn ? "Needs sign-in" : "Needs signal") : plural(totalPlants, "plant")} unavailable={limited} />
        <Choice checked={kind === "line"} onSelect={() => setKind("line")} title="One line" detail={limited ? (needsSignIn ? "Needs sign-in" : "Needs signal") : "Every plant in a line"} unavailable={limited} />
        {kind === "line" && (
          <TextField select label="Line" value={lineId} onChange={(e) => setLineId(e.target.value)} error={Boolean(errors.scope)} sx={{ "& .MuiInputBase-root": { minHeight: 48 } }}>
            {linesWithPlants.map((l) => (
              <MenuItem key={l.id} value={String(l.id)} sx={{ minHeight: 44 }}>{`${l.name} (${plural(l.plantCount, "plant")})`}</MenuItem>
            ))}
          </TextField>
        )}
        <Choice checked={kind === "population"} onSelect={() => setKind("population")} title="One population" detail="Plants of one generation in one place" />
        {kind === "population" && (
          <>
            <TextField
              select
              label="Population"
              value={populationId}
              onChange={(e) => { if (limited && !hasCopy(Number(e.target.value))) return; setPopulationId(e.target.value); }}
              error={Boolean(errors.scope)}
              SelectProps={{ MenuProps: { MenuListProps: { disabledItemsFocusable: true } }, renderValue: (v) => { const p = populations.find((x) => String(x.id) === v); return p ? `${p.lineName} · ${p.label} (${plural(p.plantCount, "plant")})` : ""; } }}
              sx={{ "& .MuiInputBase-root": { minHeight: 48 } }}
            >
              {populations.map((p) => (
                <MenuItem key={p.id} value={String(p.id)} aria-disabled={limited && !hasCopy(p.id) ? "true" : undefined} sx={{ minHeight: 44, display: "block", whiteSpace: "normal" }}>
                  <Box component="span" sx={{ display: "block" }}>{`${p.lineName} · ${p.label} (${plural(p.plantCount, "plant")})`}</Box>
                  {statusLine(statusFor(p))}
                </MenuItem>
              ))}
            </TextField>
            {populationId && statusLine(statusFor(populations.find((p) => String(p.id) === populationId) ?? { id: populationId }))}
          </>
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

      <RemovedNotices projectId={projectId} />
      {!copyMode && <UseOfflineSection projectId={projectId} projectName={projectName} lines={lines} traitCount={activeTraits.length} />}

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

      {needsSignalNote && (
        <Alert severity="info" variant="outlined" role="note" icon={<CloudOffOutlinedIcon fontSize="inherit" />} sx={{ alignItems: "center", color: "text.primary" }}>
          Needs signal. These plants are not on this phone yet. Make this population available offline when you have signal.
        </Alert>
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
          aria-disabled={startBlocked ? "true" : undefined}
          aria-describedby={startBlocked && limited ? "start-needs-signal" : undefined}
          onClick={(e) => { if (startBlocked) { e.preventDefault(); start(); } }}
          startIcon={loading ? <CircularProgress size={18} color="inherit" /> : <PlayArrowIcon />}
          sx={[{ minHeight: 48, ...focusRing }, startBlocked && dimmedButtonSx]}
        >
          {loading ? "Loading plants" : showCount && !onlyMissing ? `Start with ${plural(Math.min(count, MAX_SESSION_PLANTS), "plant")}` : "Start"}
        </Button>
        {startBlocked && limited && (
          <Box id="start-needs-signal" component="span" sx={needsSignalCaptionSx}>
            <CloudOffOutlinedIcon sx={{ fontSize: 14 }} aria-hidden="true" />
            {needsSignIn ? "Needs sign-in" : "Needs signal"}
          </Box>
        )}
        <Button component={RouterLink} to={backTo} size="large" sx={{ minHeight: 48 }}>Cancel</Button>
      </Box>
    </Box>
  );
}
