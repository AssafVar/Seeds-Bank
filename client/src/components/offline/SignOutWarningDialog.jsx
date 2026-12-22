import React from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import useOfflineData from "../../hooks/useOfflineData";
import { breakdownText } from "../../libs/syncState";
import { focusRing } from "../../styles/offlineStyle";
import useSendNowFeedback, { STILL_NO_SIGNAL } from "../../hooks/useSendNowFeedback";

const TARGET = { minHeight: 44, minWidth: 44 };

// "Sign out with items waiting?" Keep only: nothing here deletes anything. The
// items stay on this phone for this account and send after the same account
// signs in again. Stay signed in is the default and what Escape does. If the
// phone's store cannot be read, it says so and sign-out still works.
export default function SignOutWarningDialog({ unreadable = false, onStay, onSignOut }) {
  const { summary, counts, offline, needsSignIn, running, progress, sendNow } = useOfflineData();
  const feedback = useSendNowFeedback(sendNow);
  const n = summary.waiting + summary.attention;
  const unseen = counts.needsUpdate + counts.corrupt;
  const attentionOnly = n > 0 && summary.waiting === 0;
  const allSent = !unreadable && n === 0 && unseen === 0;

  let body;
  if (unreadable) {
    body = (
      <>
        <DialogContentText>We could not check what is saved on this phone.</DialogContentText>
        <DialogContentText sx={{ mt: 1 }}>Anything saved here stays on this phone and sends after you sign in again.</DialogContentText>
      </>
    );
  } else if (allSent) {
    body = <DialogContentText>All sent. Sign out now?</DialogContentText>;
  } else {
    body = (
      <>
        <DialogContentText>
          {attentionOnly
            ? `${n + unseen} ${n + unseen === 1 ? "item is" : "items are"} saved on this phone and not sent yet. ${n === 1 ? "It needs" : "They need"} your attention.`
            : `${n + unseen} ${n + unseen === 1 ? "item is" : "items are"} saved on this phone and not sent yet${n > 0 ? `: ${breakdownText(summary.values, summary.photos)}` : ""}.${summary.attention > 0 ? ` ${summary.attention} ${summary.attention === 1 ? "needs" : "need"} your attention.` : ""}`}
        </DialogContentText>
        <DialogContentText sx={{ mt: 1 }}>
          If you sign out they stay here, for this account only, and send after you sign in again. Anyone else who signs in on this phone will not see or send them.
        </DialogContentText>
        <DialogContentText role="status" sx={{ mt: feedback.stillOffline || offline ? 1 : 0 }}>
          {feedback.stillOffline ? STILL_NO_SIGNAL : offline ? "You may have no signal, so these might not send." : ""}
        </DialogContentText>
        {running && (
          <DialogContentText sx={{ mt: 1 }} role="status">
            Sending {Math.min(progress.done, Math.max(progress.total, progress.done + summary.waiting))} of {Math.max(progress.total, progress.done + summary.waiting)}...
          </DialogContentText>
        )}
      </>
    );
  }

  return (
    <Dialog open onClose={onStay} fullWidth maxWidth="xs" PaperProps={{ role: "alertdialog" }} aria-labelledby="signout-title" aria-describedby="signout-body">
      <DialogTitle id="signout-title">{allSent ? "Sign out" : "Sign out with items waiting?"}</DialogTitle>
      <DialogContent id="signout-body">{body}</DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, flexDirection: { xs: "column", sm: "row" }, alignItems: "stretch", gap: 1, "& > :not(style) ~ :not(style)": { ml: { xs: 0, sm: 1 } } }}>
        <Button autoFocus variant="contained" onClick={onStay} sx={{ ...TARGET, ...focusRing }}>
          Stay signed in
        </Button>
        {!allSent && !unreadable && summary.waiting > 0 && !needsSignIn && (
          <Box sx={{ display: "contents" }}>
            {running ? (
              <Button variant="outlined" aria-disabled="true" onClick={(e) => e.preventDefault()} sx={{ ...TARGET, cursor: "default", ...focusRing }}>
                Send now
              </Button>
            ) : (
              <Button variant="outlined" aria-disabled={feedback.busy ? "true" : undefined} onClick={(e) => (feedback.busy ? e.preventDefault() : feedback.run())} sx={{ ...TARGET, ...focusRing }}>
                Send now
              </Button>
            )}
          </Box>
        )}
        <Button color="inherit" onClick={onSignOut} sx={{ ...TARGET, color: "text.primary", ...focusRing }}>
          {allSent ? "Sign out" : "Sign out anyway"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
