import React, { useCallback, useMemo, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import Drawer from "@mui/material/Drawer";
import FormControlLabel from "@mui/material/FormControlLabel";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import CloseIcon from "@mui/icons-material/Close";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import { approveAiProposal } from "../../services/serverCalls";
import { buildApprovePayload, draftFromProposal, parseApproveError, planConfirmText, planSummary, traitsWord, validateDraft } from "../../libs/aiPopulation";
import { BOTTOM_NAV_HEIGHT } from "../../shell/constants";
import { focusRing } from "../../styles/offlineStyle";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";
import AiTraitCard from "./AiTraitCard.jsx";
import { useCoverPhotoIds } from "./ExamplePhotos.jsx";

const CONFIRM_TITLE = "ai-approve-title";

// The permanent-traits warning. Always visible on the approval screen, never hidden behind a tap.
export function PermanentNotice({ projectName }) {
  return (
    <Alert severity="warning" icon={<LockOutlinedIcon />} role="note">
      <Typography sx={{ fontWeight: 700 }}>Approving makes these permanent</Typography>
      <Typography variant="body2">
        They become normal traits of {projectName || "this project"} and stay after the AI is done. You can use them to compare and rank plants. You can archive a trait later, but the values already saved stay with the plants.
      </Typography>
    </Alert>
  );
}

// Step 2 of the AI run: check the traits the AI proposed, edit or skip them, then approve. Everything here is
// local state until the approve call; the call body is built field by field (buildApprovePayload).
//   run          the propose run (status awaiting_approval, run.proposal)
//   takenNames   names of the project's traits, for the name check
//   onApproved   (scoreRun) after the server accepted
//   onStale      () the run is no longer waiting for approval: read it again
//   onConsent    ("required" | "version") the consent sheet must open; the person presses approve again afterwards
//   draft        the edited draft, kept by the page while the proposal awaits approval (null: start from the proposal)
//   onDraft      (draft) called on every edit, so Back and Check the traits again keep the edits
//   plan         { withPhotos, limit, over, days, hours } or null: what scoring will take
export default function AiTraitApproval({ run, userId, projectId, projectName, takenNames, email, onEmailChange, onApproved, onStale, onConsent, onBack, draft: savedDraft, onDraft, plan }) {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const original = useMemo(() => draftFromProposal(run.proposal), [run.proposal]);
  const draft = savedDraft ?? original;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const rootRef = useRef(null);
  const [open, setOpen] = useState(() => new Set([0]));
  const [showErrors, setShowErrors] = useState(false);
  const [server, setServer] = useState({ banner: null, perTrait: {} });
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  // After a refused approve the cursor goes to the error, so the drawer must not give focus back to its button.
  const [restoreFocus, setRestoreFocus] = useState(true);
  const busyRef = useRef(false);
  const errorRef = useRef(null);

  const plantIds = useMemo(() => draft.flatMap((t) => t.options.flatMap((o) => o.examplePlantIds)), [draft]);
  const covers = useCoverPhotoIds({ userId, projectId, plantIds });

  const local = useMemo(() => validateDraft(draft, takenNames), [draft, takenNames]);
  const errors = useMemo(() => {
    const merged = {};
    draft.forEach((t, i) => {
      const e = { ...(showErrors ? local[i] : {}), ...(server.perTrait[i] ?? {}) };
      if (t.on && Object.keys(e).length) merged[i] = e;
    });
    return merged;
  }, [draft, local, showErrors, server.perTrait]);
  const active = draft.filter((t) => t.on);
  const badCount = Object.keys(errors).length;

  const change = useCallback(
    (i, patch) => {
      onDraft(
        draftRef.current.map((t, k) => {
          if (k !== i) return t;
          // Back to "use my trait": the trait's own text comes back, so what is sent matches what the person has.
          const restore = patch.reuse === true ? { name: original[i].name, howToJudge: original[i].howToJudge, options: original[i].options } : {};
          return { ...t, ...patch, ...restore };
        })
      );
      // An edit clears the server's complaint about that trait.
      setServer((s) => (s.perTrait[i] ? { ...s, perTrait: { ...s.perTrait, [i]: undefined } } : s));
    },
    [original, onDraft]
  );

  const toggleOpen = (i) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  const askApprove = () => {
    setServer((s) => ({ ...s, banner: null }));
    if (active.length === 0) return;
    setRestoreFocus(true);
    if (Object.keys(local).length > 0) {
      setShowErrors(true);
      // Open the cards that need a fix so the errors are in view, and put the cursor on the first one.
      setOpen((s) => new Set([...s, ...Object.keys(local).map(Number)]));
      // Centre the field so the sticky approve bar does not cover it or its error text.
      setTimeout(() => {
        const field = rootRef.current?.querySelector('[aria-invalid="true"]');
        field?.focus?.({ preventScroll: true });
        field?.scrollIntoView?.({ block: "center" });
      }, 0);
      return;
    }
    setConfirm(true);
  };

  const approve = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setServer({ banner: null, perTrait: {} });
    try {
      const result = await approveAiProposal(userId, projectId, run.id, buildApprovePayload(draft, email));
      onApproved(result?.scoreRun ?? null);
    } catch (err) {
      const parsed = parseApproveError(err, draft);
      setRestoreFocus(false);
      setConfirm(false);
      if (parsed.consent) onConsent?.(parsed.consent);
      else if (parsed.refresh) onStale?.(parsed.banner);
      else {
        setServer({ banner: parsed.banner, perTrait: parsed.perTrait, clash: parsed.clash });
        setOpen((s) => new Set([...s, ...Object.keys(parsed.perTrait).map(Number)]));
        setTimeout(() => errorRef.current?.focus?.(), 0);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const clashName = server.clash?.name;

  return (
    <Box ref={rootRef} sx={{ display: "grid", gap: 2 }}>
      <Box>
        <Typography id="ai-approve-title" data-ai-heading tabIndex={-1} variant="h5" component="h2" sx={{ fontWeight: 700 }}>Check the traits</Typography>
        <Typography color="text.secondary">
          The AI looked at {Number.isInteger(run.proposal?.sampleSize) ? run.proposal.sampleSize : "some"} of your plants and found {draft.length === 1 ? "1 trait that differs" : `${draft.length} traits that differ`}. Fix names and options, or skip a trait. The switch turns a trait on or off. Nothing is added to your project until you approve.
        </Typography>
      </Box>

      {server.banner && (
        <Alert severity="error" role="alert" tabIndex={-1} ref={errorRef}>
          {clashName ? (
            <>
              <b>Nothing was added.</b> A trait called “{clashName}” already exists in this project. Rename it below and approve again.
            </>
          ) : (
            server.banner
          )}
        </Alert>
      )}

      <PermanentNotice projectName={projectName} />

      {draft.map((t, i) => (
        <AiTraitCard
          key={t.key}
          trait={t}
          index={i}
          open={open.has(i)}
          onToggleOpen={() => toggleOpen(i)}
          onChange={(patch) => change(i, patch)}
          errors={errors[i] ?? {}}
          userId={userId}
          projectId={projectId}
          covers={covers}
          sampleSize={run.proposal?.sampleSize}
        />
      ))}

      <Box
        sx={{
          position: "sticky",
          bottom: { xs: BOTTOM_NAV_HEIGHT, md: 0 },
          zIndex: 2,
          bgcolor: "background.paper",
          borderTop: 1,
          borderColor: "divider",
          p: 1.5,
          mx: -1.5,
          display: "grid",
          gap: 1,
        }}
      >
        {badCount > 0 && (
          <Typography color="error" variant="body2" role="alert">
            Fix {badCount} {badCount === 1 ? "trait" : "traits"} above before you approve.
          </Typography>
        )}
        {active.length === 0 && <Typography variant="body2" color="text.secondary">Turn on at least one trait to continue.</Typography>}
        <FormControlLabel
          sx={{ m: 0, minHeight: 44 }}
          control={<Checkbox checked={email} onChange={(e) => onEmailChange(e.target.checked)} />}
          label="Email me when it is ready"
        />
        {plan && <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>{planSummary(plan)}</Typography>}
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
          {onBack && (
            <Button onClick={onBack} sx={{ minHeight: 44, ...focusRing }}>Back</Button>
          )}
          <NeedsSignalButton variant="contained" disabled={active.length === 0} onClick={askApprove} sx={{ minHeight: 44, flex: 1, ...focusRing }}>
            Approve {traitsWord(active.length)} and start scoring
          </NeedsSignalButton>
        </Box>
      </Box>

      <Drawer
        open={confirm}
        anchor={isPhone ? "bottom" : "right"}
        onClose={busy ? undefined : () => setConfirm(false)}
        ModalProps={{ disableRestoreFocus: !restoreFocus }}
        PaperProps={{
          role: "alertdialog",
          "aria-modal": "true",
          "aria-labelledby": CONFIRM_TITLE,
          sx: { display: "flex", flexDirection: "column", ...(isPhone ? { maxHeight: "92%", borderTopLeftRadius: 16, borderTopRightRadius: 16 } : { width: 440, maxWidth: "100vw" }) },
        }}
      >
        <Box sx={{ display: "flex", alignItems: "center", px: 2, py: 1, borderBottom: 1, borderColor: "divider" }}>
          <Typography id={CONFIRM_TITLE} variant="h6" component="h2" sx={{ flex: 1 }}>
            Add {traitsWord(active.length)} to {projectName || "this project"}?
          </Typography>
          <IconButton aria-label="Close" onClick={() => setConfirm(false)} disabled={busy} sx={{ width: 44, height: 44, ...focusRing }}>
            <CloseIcon />
          </IconButton>
        </Box>
        <Box sx={{ flex: 1, overflowY: "auto", p: 2, display: "grid", gap: 1.5, alignContent: "start" }}>
          <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1 }}>
            {active.map((t) => (
              <Box component="li" key={t.key} sx={{ display: "flex", gap: 1, alignItems: "center", border: 1, borderColor: "divider", borderRadius: 1, p: 1.25 }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>{t.name.trim()}</Typography>
                  <Typography variant="body2" color="text.secondary">{t.options.map((o) => o.label.trim()).join(", ")}</Typography>
                </Box>
                <Chip size="small" variant="outlined" label={t.reuse ? "Your trait" : "New"} />
              </Box>
            ))}
          </Box>
          <Alert severity="warning" icon={<LockOutlinedIcon />}>
            These traits are added for good and stay after the AI is done. {planConfirmText(plan)}
          </Alert>
        </Box>
        <Box sx={{ display: "flex", justifyContent: "flex-end", flexWrap: "wrap", gap: 1, p: 2, borderTop: 1, borderColor: "divider" }}>
          <Button onClick={() => setConfirm(false)} disabled={busy} sx={{ minHeight: 44, ...focusRing }}>Go back</Button>
          <Button variant="contained" onClick={approve} disabled={busy} sx={{ minHeight: 44, ...focusRing }}>
            {busy ? "Adding…" : "Add traits and start scoring"}
          </Button>
        </Box>
      </Drawer>
    </Box>
  );
}
