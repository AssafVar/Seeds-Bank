import React, { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import LinearProgress from "@mui/material/LinearProgress";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import CloseIcon from "@mui/icons-material/Close";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import CloudUploadOutlinedIcon from "@mui/icons-material/CloudUploadOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import ScheduleOutlinedIcon from "@mui/icons-material/ScheduleOutlined";
import useInstall from "../../hooks/useInstall";
import useOfflineData from "../../hooks/useOfflineData";
import useServiceWorkerUpdate from "../../hooks/useServiceWorkerUpdate";
import { breakdownText, minutesUntil, reasonFor, tappedTime } from "../../libs/syncState";
import { focusRing, monoTagSx, sectionHeadingSx, syncRowSx } from "../../styles/offlineStyle";
import { isScoreSessionPath } from "../../shell/scoreRoute";
import NeedsSignalButton from "./NeedsSignalButton";
import { useOfflineUi } from "./OfflineUiProvider";

const PAGE = 20;
const TARGET = { minHeight: 44, minWidth: 44 };
export const SEND_NOW_TOAST = "Needs signal. Your items stay on this phone.";

// The phone's copy of a photo, as a 48 px thumbnail. Plain data: URL from the stored JPEG, never from the server.
function PhotoThumbnail({ item }) {
  const { photoStore } = useOfflineData();
  const { blobId } = item;
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let alive = true;
    photoStore
      ?.preview({ blobId })
      .then((url) => alive && setSrc(url))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [photoStore, blobId]);
  return (
    <Box
      aria-hidden="true"
      data-testid="sync-photo-thumb"
      sx={{ width: 48, height: 48, flexShrink: 0, borderRadius: 1, overflow: "hidden", bgcolor: "action.hover", border: 1, borderColor: "divider" }}
    >
      {src ? (
        <Box component="img" src={src} alt="" sx={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
      ) : (
        <Box sx={{ width: "100%", height: "100%", display: "grid", placeItems: "center", color: "text.secondary" }}>
          <ImageOutlinedIcon aria-hidden="true" />
        </Box>
      )}
    </Box>
  );
}

function ItemRow({ item, actions, status }) {
  const isPhoto = item.kind === "photo";
  const what = isPhoto ? "Photo" : item.valueText ?? "";
  return (
    <Box component="li" sx={syncRowSx} data-testid="sync-row">
      <Box sx={{ display: "flex", gap: 1, alignItems: "baseline", minWidth: 0 }}>
        <Typography noWrap title={item.plantTag ?? ""} sx={{ ...monoTagSx, maxWidth: "50%" }}>
          {item.plantTag ?? "Plant"}
        </Typography>
        {!isPhoto && (
          <Typography noWrap title={item.traitName ?? ""} sx={{ minWidth: 0 }}>
            {item.traitName ?? ""}
          </Typography>
        )}
        {status && <Box sx={{ ml: "auto", flexShrink: 0, display: "flex", alignItems: "center", gap: 0.5, color: "text.secondary", fontSize: 13 }}>{status}</Box>}
      </Box>
      {isPhoto ? (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <PhotoThumbnail item={item} />
          <Typography sx={{ color: "text.primary" }}>{what}</Typography>
        </Box>
      ) : (
        <Typography sx={{ color: "text.primary" }}>{what}</Typography>
      )}
      <Typography sx={{ color: "text.secondary", fontSize: 12 }}>Tapped {tappedTime(item.createdAt)}</Typography>
      {item.status === "attention" && (
        <Typography title={reasonFor(item.lastError?.code)} sx={{ color: "text.primary", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
          {reasonFor(item.lastError?.code)}
        </Typography>
      )}
      {actions}
    </Box>
  );
}

// "On this phone": everything that waits, what needs attention, and Send now.
// Phone: bottom sheet. Desktop: right drawer. Text only: everything from the
// phone's store or the server is rendered as plain text.
export default function SyncSheet({ open, onClose }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const navigate = useNavigate();
  const location = useLocation();
  const { announce } = useOfflineUi();
  const { isIos } = useInstall();
  const update = useServiceWorkerUpdate();
  const { items, counts, summary, chip, needsSignIn, offline, running, progress, retryAt, sendNow, retryItem, discardItem } = useOfflineData();

  const titleRef = useRef(null);
  const keepRef = useRef(null);
  const stayRef = useRef(null);
  const retryRefs = useRef({});
  const [focusAfter, setFocusAfter] = useState(null); // { removedId, nextId }
  const [shown, setShown] = useState(PAGE);
  const [shownAttention, setShownAttention] = useState(PAGE);
  const [confirmDiscard, setConfirmDiscard] = useState(null);
  const [confirmLeave, setConfirmLeave] = useState(false);

  useEffect(() => {
    if (open) {
      setShown(PAGE);
      setShownAttention(PAGE);
      const t = setTimeout(() => titleRef.current?.focus(), 0);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [open]);

  const attention = items.filter((i) => i.status === "attention");
  const waiting = items.filter((i) => i.status !== "attention");
  const waitingN = summary.waiting;
  const empty = waitingN + summary.attention === 0;

  // After Retry or Discard the row is gone: focus goes to the next row's Retry, else the
  // section heading, else the sheet title.
  useEffect(() => {
    if (!focusAfter || attention.some((i) => i.id === focusAfter.removedId)) return;
    const next = focusAfter.nextId && attention.some((i) => i.id === focusAfter.nextId) ? retryRefs.current[focusAfter.nextId] : null;
    (next ?? document.getElementById("sync-attention-heading") ?? titleRef.current)?.focus();
    setFocusAfter(null);
  }, [focusAfter, attention]);

  const leaving = (id) => {
    const index = attention.findIndex((i) => i.id === id);
    setFocusAfter({ removedId: id, nextId: attention[index + 1]?.id ?? null });
  };

  const goSignIn = () => {
    onClose();
    navigate("/signin", { state: { from: location } });
  };
  const signIn = () => {
    if (isScoreSessionPath(location.pathname)) setConfirmLeave(true);
    else goSignIn();
  };

  const reload = () => {
    if (update.status === "waiting") update.apply();
    else window.location.reload();
  };

  const retryDue = !offline && !running && waitingN > 0 && retryAt && retryAt > Date.now();
  const unknownCount = counts.needsUpdate;

  let status;
  if (empty && chip?.kind === "sent") {
    status = { icon: <CheckCircleOutlineIcon />, text: `All sent. ${progress.total} ${progress.total === 1 ? "item" : "items"}, each once.` };
  } else if (empty) {
    status = { icon: <CheckCircleOutlineIcon />, text: "Nothing waiting on this phone." };
  } else if (offline && waitingN > 0) {
    status = {
      icon: <CloudOffOutlinedIcon />,
      text: "No signal right now, so they cannot be sent yet.",
      more: `${waitingN} ${waitingN === 1 ? "item is" : "items are"} safe on this phone and will send when you are back online.`,
    };
  } else if (running && waitingN > 0) {
    const total = Math.max(progress.total, progress.done + waitingN);
    status = { icon: <CloudUploadOutlinedIcon />, text: `Sending ${Math.min(progress.done, total)} of ${total}. You can keep working.`, bar: Math.round((Math.min(progress.done, total) / total) * 100) };
  } else if (retryDue) {
    status = { icon: <ScheduleOutlinedIcon />, text: `The last try did not go through. Trying again in ${minutesUntil(retryAt)} min.` };
  } else if (waitingN > 0) {
    status = { icon: <ScheduleOutlinedIcon />, text: `${waitingN} ${waitingN === 1 ? "item is" : "items are"} waiting to send.` };
  } else {
    status = { icon: <ErrorOutlineIcon />, text: "Some items were not sent." };
  }
  const breakdown = waitingN > 0 ? breakdownText(summary.valuesWaiting, summary.photosWaiting) : "";

  return (
    <>
      <Drawer
        open={open}
        onClose={onClose}
        anchor={phone ? "bottom" : "right"}
        PaperProps={{
          role: "dialog",
          "aria-modal": true,
          "aria-labelledby": "sync-sheet-title",
          "data-anchor": phone ? "bottom" : "right",
          sx: phone
            ? { maxHeight: "85vh", borderTopLeftRadius: 16, borderTopRightRadius: 16, display: "flex", flexDirection: "column" }
            : { width: 420, maxWidth: "100vw", display: "flex", flexDirection: "column" },
        }}
      >
        {phone && <Box aria-hidden="true" sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: "divider", mx: "auto", mt: 1 }} />}
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, px: 2, pt: phone ? 1 : 2, pb: 1, borderBottom: 1, borderColor: "divider" }}>
          <Typography id="sync-sheet-title" ref={titleRef} tabIndex={-1} variant="h6" component="h2" sx={{ fontWeight: 700, outline: "none", minWidth: 0 }}>
            On this phone
          </Typography>
          <IconButton onClick={onClose} aria-label="Close" sx={{ width: 44, height: 44, ml: "auto", ...focusRing }}>
            <CloseIcon />
          </IconButton>
        </Box>

        <Box sx={{ flex: "1 1 auto", overflowY: "auto", px: 2, py: 2, display: "flex", flexDirection: "column", gap: 2 }}>
          <Box data-testid="sync-status">
            <Box sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}>
              <Box aria-hidden="true" sx={{ color: "text.secondary", display: "flex", mt: 0.25 }}>
                {status.icon}
              </Box>
              <Box>
                <Typography>{status.text}</Typography>
                {status.more && <Typography sx={{ color: "text.secondary" }}>{status.more}</Typography>}
                {breakdown && <Typography sx={{ color: "text.secondary", fontSize: 13 }}>{breakdown}</Typography>}
              </Box>
            </Box>
            {status.bar !== undefined && <LinearProgress variant="determinate" value={status.bar} aria-label="Sending progress" sx={{ mt: 1 }} />}
          </Box>

          {needsSignIn && !empty && (
            <Alert severity="warning" icon={<LockOutlinedIcon fontSize="inherit" />} sx={{ alignItems: "center" }}>
              <Typography>Sign in to send your {waitingN + summary.attention} waiting {waitingN + summary.attention === 1 ? "item" : "items"}.</Typography>
              <Typography sx={{ color: "text.secondary" }}>You can keep scoring. Nothing is lost.</Typography>
            </Alert>
          )}
          {unknownCount > 0 && (
            <Alert severity="info" action={<Button color="inherit" onClick={reload} sx={{ ...TARGET, ...focusRing }}>Reload</Button>}>
              {unknownCount} {unknownCount === 1 ? "item was" : "items were"} saved by a newer version of Seeds-Bank. Reload to update, then they will send.
            </Alert>
          )}
          {counts.corrupt > 0 && (
            <Alert severity="warning">
              <Typography>Some items on this phone could not be read.</Typography>
              <Typography sx={{ color: "text.secondary" }}>They are kept untouched. Update the app, then open this again.</Typography>
            </Alert>
          )}
          {isIos && (
            <Typography sx={{ color: "text.secondary", fontSize: 13, display: "flex", gap: 0.75, alignItems: "flex-start" }}>
              <InfoOutlinedIcon aria-hidden="true" sx={{ fontSize: 16, mt: 0.25 }} />
              On iPhone, items waiting to send go out when you open Seeds-Bank with signal, not in the background.
            </Typography>
          )}

          {attention.length > 0 && (
            <section aria-labelledby="sync-attention-heading">
              <Typography id="sync-attention-heading" component="h3" sx={sectionHeadingSx} tabIndex={-1}>
                <ErrorOutlineIcon aria-hidden="true" sx={{ fontSize: 20, color: "error.main" }} />
                Needs your attention ({attention.length})
              </Typography>
              <Typography sx={{ color: "text.secondary", fontSize: 13, mt: 0.5 }}>These were not sent. Nothing was lost: the original value is shown.</Typography>
              <Box component="ul" sx={{ p: 0, m: 0 }}>
                {attention.slice(0, shownAttention).map((item) => {
                  const label = (item.kind === "photo" ? `photo for ${item.plantTag ?? "plant"}` : `${item.traitName ?? "value"} ${item.valueText ?? ""} for ${item.plantTag ?? "plant"}`).replace(/\s+/g, " ").trim();
                  return (
                    <ItemRow
                      key={item.id}
                      item={item}
                      actions={
                        <Box sx={{ display: "flex", gap: 1, mt: 0.5, flexDirection: "row", justifyContent: "flex-end", "& > button": phone ? { flex: 1 } : {} }}>
                          <Button
                            variant="outlined"
                            ref={(el) => {
                              retryRefs.current[item.id] = el;
                            }}
                            onClick={() => {
                              leaving(item.id);
                              retryItem(item.id);
                            }}
                            aria-label={`Retry ${label}`}
                            sx={{ ...TARGET, ...focusRing }}
                          >
                            Retry
                          </Button>
                          <Button color="inherit" startIcon={<DeleteOutlineIcon />} onClick={() => setConfirmDiscard(item)} aria-label={`Discard ${label}`} sx={{ ...TARGET, color: "text.primary", ...focusRing }}>
                            Discard
                          </Button>
                        </Box>
                      }
                    />
                  );
                })}
              </Box>
              {attention.length > shownAttention && (
                <Button
                  variant="outlined"
                  onClick={() => {
                    setShownAttention((n) => n + PAGE);
                    announce(`${Math.min(PAGE, attention.length - shownAttention)} more shown`);
                  }}
                  sx={{ ...TARGET, mt: 1, ...focusRing }}
                >
                  Show 20 more
                </Button>
              )}
            </section>
          )}

          {waiting.length > 0 && (
            <section aria-labelledby="sync-waiting-heading">
              <Typography id="sync-waiting-heading" component="h3" sx={sectionHeadingSx}>
                <ScheduleOutlinedIcon aria-hidden="true" sx={{ fontSize: 20 }} />
                Waiting to send ({waiting.length})
              </Typography>
              <Box component="ul" sx={{ p: 0, m: 0 }}>
                {waiting.slice(0, shown).map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    status={
                      item.status === "sending" ? (
                        <>
                          <CloudUploadOutlinedIcon aria-hidden="true" sx={{ fontSize: 16 }} /> Sending
                        </>
                      ) : offline ? (
                        <>
                          <CloudOffOutlinedIcon aria-hidden="true" sx={{ fontSize: 16 }} /> Waiting for signal
                        </>
                      ) : (
                        <>
                          <ScheduleOutlinedIcon aria-hidden="true" sx={{ fontSize: 16 }} /> Waiting
                        </>
                      )
                    }
                  />
                ))}
              </Box>
              {waiting.length > shown && (
                <Button
                  variant="outlined"
                  onClick={() => {
                    setShown((n) => n + PAGE);
                    announce(`${Math.min(PAGE, waiting.length - shown)} more shown`);
                  }}
                  sx={{ ...TARGET, mt: 1, ...focusRing }}
                >
                  Show 20 more
                </Button>
              )}
            </section>
          )}
        </Box>

        {(waitingN > 0 || needsSignIn) && !empty && (
          <Box sx={{ px: 2, py: 1.5, borderTop: 1, borderColor: "divider", display: "flex", flexDirection: "column", alignItems: phone ? "stretch" : "flex-end" }}>
            {needsSignIn ? (
              <NeedsSignalButton variant="contained" onClick={signIn} needsSignalMessage="Needs signal. Sign in when you have signal." sx={{ ...TARGET, ...focusRing }}>
                Sign in
              </NeedsSignalButton>
            ) : running ? (
              <>
                <Button variant="contained" aria-disabled="true" aria-describedby="sync-sending-caption" onClick={(e) => e.preventDefault()} sx={{ ...TARGET, cursor: "default", ...focusRing }}>
                  Send now
                </Button>
                <Typography id="sync-sending-caption" sx={{ color: "text.secondary", fontSize: 12, mt: 0.5 }}>
                  Sending...
                </Typography>
              </>
            ) : (
              <NeedsSignalButton variant="contained" onClick={sendNow} needsSignalMessage={SEND_NOW_TOAST} sx={{ ...TARGET, ...focusRing }}>
                Send now
              </NeedsSignalButton>
            )}
          </Box>
        )}
      </Drawer>

      <Dialog
        open={Boolean(confirmDiscard)}
        onClose={() => setConfirmDiscard(null)}
        PaperProps={{ role: "alertdialog" }}
        TransitionProps={{ onEntered: () => keepRef.current?.focus() }}
        aria-labelledby="discard-title"
        aria-describedby="discard-body"
      >
        <DialogTitle id="discard-title">{confirmDiscard?.kind === "photo" ? "Discard this photo?" : "Discard this value?"}</DialogTitle>
        <DialogContent>
          <DialogContentText id="discard-body">
            {confirmDiscard?.kind === "photo"
              ? "This picture was never sent. It will be deleted from this phone. This cannot be undone."
              : `${confirmDiscard?.traitName ?? "This value"} ${confirmDiscard?.valueText ?? ""} for ${confirmDiscard?.plantTag ?? "this plant"} was never sent. It will be deleted from this phone. This cannot be undone. The plant's earlier values are not touched.`}
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button ref={keepRef} variant="outlined" onClick={() => setConfirmDiscard(null)} sx={{ ...TARGET, ...focusRing }}>
            Keep
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={async () => {
              const id = confirmDiscard.id;
              leaving(id);
              setConfirmDiscard(null);
              await discardItem(id);
            }}
            sx={{ ...TARGET, ...focusRing }}
          >
            Discard
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={confirmLeave} onClose={() => setConfirmLeave(false)} PaperProps={{ role: "alertdialog" }} TransitionProps={{ onEntered: () => stayRef.current?.focus() }} aria-labelledby="leave-title" aria-describedby="leave-body">
        <DialogTitle id="leave-title">Leave this session to sign in?</DialogTitle>
        <DialogContent>
          <DialogContentText id="leave-body">Sign in leaves this session. Your saved values stay on this phone. Start the session again to continue.</DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button ref={stayRef} variant="outlined" onClick={() => setConfirmLeave(false)} sx={{ ...TARGET, ...focusRing }}>
            Stay
          </Button>
          <Button
            variant="contained"
            onClick={() => {
              setConfirmLeave(false);
              goSignIn();
            }}
            sx={{ ...TARGET, ...focusRing }}
          >
            Leave and sign in
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
