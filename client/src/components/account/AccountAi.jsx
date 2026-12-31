import React, { useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import FormControlLabel from "@mui/material/FormControlLabel";
import Switch from "@mui/material/Switch";
import Typography from "@mui/material/Typography";
import AiConsentSheet from "../ai/AiConsentSheet";
import useAiStatus from "../../hooks/useAiStatus";
import useConnectivity from "../../hooks/useConnectivity";
import { AI_LOAD_FAILED, AI_NOT_AVAILABLE, AI_OFF_FAILED, CONNECTION_NEEDED } from "../../libs/aiNotice";
import { focusRing } from "../../styles/offlineStyle";

// "AI help": the on/off switch for the account's one-time agreement. Turning it on shows the notice first;
// nothing is recorded until the person presses Agree. Turning it off sends the withdrawal at once and
// cancels the runs that are still waiting (values already saved stay).
export default function AccountAi() {
  const ai = useAiStatus();
  const { status: connection } = useConnectivity();
  const offline = connection === "offline";
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const switchRef = useRef(null);

  if (ai.phase === "loading") return <Typography role="status" color="text.secondary">Loading…</Typography>;
  if (ai.phase === "error") {
    return (
      <Box sx={{ display: "grid", gap: 1 }}>
        <Typography color="text.secondary">{offline ? CONNECTION_NEEDED : AI_LOAD_FAILED}</Typography>
        {!offline && <Button onClick={ai.refetch} sx={{ minHeight: 44, justifySelf: "start", ...focusRing }}>Try again</Button>}
      </Box>
    );
  }
  if (!ai.enabled) return <Typography color="text.secondary">{AI_NOT_AVAILABLE}</Typography>;

  const toggle = async (e) => {
    if (offline || busy) return;
    setError("");
    setSaved("");
    if (e.target.checked) {
      setSheet(true);
      return;
    }
    setBusy(true);
    const result = await ai.setConsent(false);
    setBusy(false);
    if (result.ok) setSaved("AI help is off. Waiting runs are cancelled. Values already saved stay.");
    else setError(result.message || AI_OFF_FAILED);
  };

  const closeSheet = () => {
    setSheet(false);
    switchRef.current?.focus();
  };

  return (
    <Box sx={{ display: "grid", gap: 1.25 }}>
      <FormControlLabel
        control={
          <Switch
            checked={ai.consent}
            onChange={toggle}
            disabled={busy || offline}
            inputRef={switchRef}
            inputProps={{ "aria-describedby": "ai-help-note" }}
            sx={{ "& .MuiSwitch-switchBase.Mui-focusVisible + .MuiSwitch-track": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 } }}
          />
        }
        label="Let our AI look at my plant photos"
        sx={{ minHeight: 44, mx: 0, gap: 1 }}
      />
      <Typography id="ai-help-note" variant="body2" color="text.secondary">
        {offline
          ? CONNECTION_NEEDED
          : ai.consent
            ? "On. Our own AI checks photos on our own server, only when you ask. Switching off cancels waiting runs."
            : "Off. Nothing is sent to the AI until you agree."}
      </Typography>
      {error && <Alert severity="error" role="alert">{error}</Alert>}
      {saved && <Alert severity="success" role="status">{saved}</Alert>}
      <AiConsentSheet
        open={sheet}
        status={ai.status}
        onAgree={() => ai.setConsent(true)}
        onAgreed={() => {
          closeSheet();
          setSaved("AI help is on. You can switch it off here any time.");
        }}
        onClose={closeSheet}
      />
    </Box>
  );
}
