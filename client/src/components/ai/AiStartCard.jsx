import React from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import FormControlLabel from "@mui/material/FormControlLabel";
import Typography from "@mui/material/Typography";
import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import AccessTimeOutlinedIcon from "@mui/icons-material/AccessTimeOutlined";
import PauseCircleOutlineIcon from "@mui/icons-material/PauseCircleOutline";
import { START_ERROR_COPY, plantsWord, planDaysText, scorePlan, whenLabel } from "../../libs/aiPopulation";
import { focusRing } from "../../styles/offlineStyle";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

// The start card of a population (mockup C3, option A): what the AI will do, how long it takes, the daily limit,
// the email tick (off by default; only the yes/no is sent, never an address) and the button.
//   plantCount   plants in the population (the server gives no "with photos" count before a run starts)
//   status       the AI status (dailyLimit, usedToday, resetsAt)
//   note         a plain line above the button (for example "You stopped it. Nothing was added.")
//   error        fixed copy for a failed start
export default function AiStartCard({ populationName, plantCount, withPhotos, status, email, onEmail, onStart, busy, error, note }) {
  const limit = Number(status?.dailyLimit) || 0;
  const used = Number(status?.usedToday) || 0;
  const limitUsed = limit > 0 && used >= limit;
  const resets = whenLabel(status?.resetsAt);
  const noPlants = plantCount === 0;
  const known = Number.isInteger(withPhotos);
  const noPhotos = known && withPhotos === 0 && !noPlants;
  const plan = scorePlan({ withPhotos, dailyLimit: limit, usedToday: used });

  return (
    <Box component="section" aria-labelledby="ai-start-title" sx={{ border: 1, borderColor: "divider", borderRadius: 2, p: 2, display: "grid", gap: 2, bgcolor: "background.paper" }}>
      <Box>
        <Typography id="ai-start-title" data-ai-heading tabIndex={-1} variant="h6" component="h2" sx={{ fontWeight: 700 }}>Group this population with AI</Typography>
        <Typography color="text.secondary">
          Let the AI find the traits that differ between {populationName ? `the plants of ${populationName}` : "these plants"}, then score every plant. You end up with groups you can pick from.
        </Typography>
      </Box>

      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
        <Chip label={plantsWord(plantCount)} />
        {known ? <Chip label={`${withPhotos} with photos`} /> : null}
        <Chip variant="outlined" label={known ? `${Math.max(0, plantCount - withPhotos)} without are left out` : "Plants without photos are left out"} />
      </Box>

      <Alert severity="warning" icon={<AccessTimeOutlinedIcon />} role="note">
        {plan?.over ? (
          <>
            <Typography sx={{ fontWeight: 700 }}>This takes about {plan.days} days</Typography>
            <Typography variant="body2">{planDaysText(plan)}</Typography>
          </>
        ) : (
          <>
            <Typography sx={{ fontWeight: 700 }}>This takes several hours</Typography>
            <Typography variant="body2">
              {plan ? `As a guide, ${plantsWord(withPhotos)} with photos take ${plan.hours} on our server.` : "As a guide, 60 plants take about 7 hours on our server."} You can close the app. It keeps going, and you can come back to this page any time.
            </Typography>
          </>
        )}
      </Alert>

      <Box component="ol" sx={{ m: 0, pl: 2.5, display: "grid", gap: 0.75 }}>
        <li><b>The AI finds the traits.</b> It looks at a sample of your plants. About 1 hour.</li>
        <li><b>You check and approve them.</b> Nothing is added to your project before you say so.</li>
        <li><b>The AI scores every plant with a photo.</b> This is the long part.</li>
      </Box>

      <Typography variant="body2" color="text.secondary">
        Daily limit: {limit > 0 ? `${limit} plants a day` : "a number of plants a day"}.{plan?.over ? "" : " A bigger population pauses overnight and carries on by itself the next day."}
      </Typography>

      {limitUsed && (
        <Alert severity="warning" icon={<PauseCircleOutlineIcon />} role="alert">
          Today’s limit is used up: {plantsWord(used)} checked. You can start this {resets ? resets : "tomorrow"}.
        </Alert>
      )}
      {noPhotos && <Alert severity="info">{START_ERROR_COPY.no_photos}</Alert>}
      {noPlants && <Alert severity="info">This population has no plants yet. Add plants and photos first. The AI only looks at plants with photos.</Alert>}
      {note && <Alert severity="info">{note}</Alert>}
      {error && <Alert severity="error" role="alert">{error}</Alert>}

      <FormControlLabel
        sx={{ m: 0, minHeight: 44 }}
        control={<Checkbox checked={email} onChange={(e) => onEmail(e.target.checked)} />}
        label="Email me when it is ready"
      />

      <Box>
        <NeedsSignalButton
          variant="contained"
          startIcon={<AutoAwesomeOutlinedIcon />}
          onClick={onStart}
          disabled={busy || limitUsed || noPlants || noPhotos}
          sx={{ minHeight: 44, ...focusRing }}
        >
          {busy ? "Starting…" : "Group with AI"}
        </NeedsSignalButton>
      </Box>
    </Box>
  );
}
