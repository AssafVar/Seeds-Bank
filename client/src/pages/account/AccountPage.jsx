import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Typography from "@mui/material/Typography";
import AccountAi from "../../components/account/AccountAi";
import AccountAppearance from "../../components/account/AccountAppearance";
import AccountBlock from "../../components/account/AccountBlock";
import AccountDelete from "../../components/account/AccountDelete";
import AccountDetails from "../../components/account/AccountDetails";
import AccountOffline from "../../components/account/AccountOffline";
import AccountPassword from "../../components/account/AccountPassword";
import AccountSession from "../../components/account/AccountSession";
import useAuth from "../../hooks/useAuth";
import useOfflineBundles from "../../hooks/useOfflineBundles";

// The ids are the only hashes the page acts on; anything else in the URL is ignored.
const SECTIONS = [
  { id: "details", label: "Details", title: "Name and email", description: "How you appear in the app and how you sign in.", Body: AccountDetails },
  { id: "password", label: "Password", title: "Password", description: "Choose a new password. You stay signed in on this device.", Body: AccountPassword },
  { id: "appearance", label: "Appearance", title: "Appearance", description: "Light, dark, or follow your device.", Body: AccountAppearance },
  { id: "ai", label: "AI help", title: "AI help", description: "Let our AI look at your plant photos. Off until you agree.", Body: AccountAi },
  { id: "offline", label: "Offline", title: "Offline on this phone", description: "Populations saved on this phone for use without signal.", Body: AccountOffline },
  { id: "session", label: "Session", title: "Session", description: "Sign out of Seeds-Bank on this device.", Body: AccountSession },
  { id: "delete", label: "Delete", title: "Delete account", description: "Remove your account for good.", Body: AccountDelete, danger: true },
];
const IDS = SECTIONS.map((s) => s.id);

function scrollToSection(id) {
  const el = IDS.includes(id) ? document.getElementById(id) : null;
  if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "start" });
}

function AccountPage() {
  const { activeUser } = useAuth();
  const navigate = useNavigate();
  const { hash } = useLocation();
  // "Offline on this phone" is left out while this browser cannot keep offline data.
  const { available: offlineAvailable } = useOfflineBundles();
  const sections = useMemo(() => SECTIONS.filter((s) => s.id !== "offline" || offlineAvailable), [offlineAvailable]);
  const visibleIds = sections.map((s) => s.id).join(",");
  const [active, setActive] = useState(IDS.includes(hash.slice(1)) ? hash.slice(1) : IDS[0]);

  // Landing on /app/account#password scrolls there once.
  // Only on mount: later hash changes come from our own chip clicks.
  const initialHash = useRef(hash);
  // After a chip click or a hash landing the chip stays pinned until the user scrolls by hand: near the
  // end of a short page a section can't reach the top, and the observer would hand the highlight
  // back to the section above it.
  const pinned = useRef(false);
  // Once the user scrolls by hand, the URL hash follows the highlighted section, so a copied
  // link or a reload lands where they are rather than on the last chip they clicked.
  const scrolledByHand = useRef(false);
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const hashRef = useRef(hash);
  hashRef.current = hash;
  const navRef = useRef(null);
  useEffect(() => {
    if (IDS.includes(initialHash.current.slice(1))) pinned.current = true;
    scrollToSection(initialHash.current.slice(1));
  }, []);

  // Highlight the chip of the section nearest the top. Not available in jsdom.
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return undefined;
    const ids = visibleIds.split(",");
    // Always kept current, even while a chip is pinned, so unpinning never reads a stale set.
    const visible = new Set();
    const pick = () => {
      if (pinned.current) return;
      const doc = document.documentElement;
      // At the bottom of a short page the last sections can't reach the top band, so the end
      // of the page means the last section.
      const atBottom = window.scrollY > 0 && window.scrollY + window.innerHeight >= doc.scrollHeight - 2;
      const next = atBottom ? ids[ids.length - 1] : ids.find((id) => visible.has(id));
      if (!next) return;
      setActive(next);
      if (scrolledByHand.current && hashRef.current !== `#${next}`) {
        navigateRef.current({ hash: `#${next}` }, { replace: true });
      }
    };
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => (entry.isIntersecting ? visible.add(entry.target.id) : visible.delete(entry.target.id)));
        pick();
      },
      { rootMargin: "-80px 0px -55% 0px" }
    );
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
    const unpin = () => {
      pinned.current = false;
      scrolledByHand.current = true;
    };
    const events = ["wheel", "touchmove", "keydown"];
    events.forEach((name) => window.addEventListener(name, unpin, { passive: true }));
    window.addEventListener("scroll", pick, { passive: true });
    return () => {
      observer.disconnect();
      events.forEach((name) => window.removeEventListener(name, unpin));
      window.removeEventListener("scroll", pick);
    };
  }, [visibleIds]);

  // Keep the active chip inside the scrolling bar (the last chips are clipped on a phone).
  useEffect(() => {
    const bar = navRef.current;
    const chip = bar?.querySelector("[aria-current]");
    if (!bar || !chip || typeof bar.scrollTo !== "function") return;
    const left = chip.offsetLeft - (bar.clientWidth - chip.offsetWidth) / 2;
    bar.scrollTo({ left: Math.max(0, left), behavior: "smooth" });
  }, [active]);

  const jump = useCallback(
    (id) => (e) => {
      e.preventDefault();
      pinned.current = true;
      setActive(id);
      scrollToSection(id);
      navigate({ hash: `#${id}` }, { replace: true });
    },
    [navigate]
  );

  return (
    <Box sx={{ maxWidth: 860 }}>
      <Typography variant="h1" sx={{ fontSize: { xs: 26, md: 32 }, fontWeight: 700 }}>
        Account
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5, mb: 2, overflowWrap: "anywhere" }}>
        {activeUser?.userName ? `${activeUser.userName}, ` : ""}
        your sign-in details and how the app looks.
      </Typography>

      <Box
        component="nav"
        ref={navRef}
        aria-label="Jump to section"
        sx={{
          // Phone: the chips wrap onto a second row so every section is reachable without a hidden
          // sideways swipe, and the bar scrolls away with the page. From 600 px up they fit one
          // sticky row (and still scroll if a long label ever overflows).
          position: { xs: "static", sm: "sticky" },
          top: 0,
          zIndex: 2,
          display: "flex",
          flexWrap: { xs: "wrap", sm: "nowrap" },
          gap: 1,
          overflowX: { xs: "visible", sm: "auto" },
          mx: { xs: -2, sm: -3 },
          px: { xs: 2, sm: 3 },
          py: 1,
          bgcolor: "background.default",
          borderBottom: 1,
          borderColor: "divider",
          scrollbarWidth: "none",
        }}
      >
        {sections.map(({ id, label }) => {
          const isActive = active === id;
          return (
            <ButtonBase
              key={id}
              component="a"
              href={`#${id}`}
              onClick={jump(id)}
              aria-current={isActive ? "true" : undefined}
              focusRipple
              sx={{
                flex: "none",
                minHeight: 44,
                px: 2,
                borderRadius: 99,
                border: 1,
                borderColor: isActive ? "primary.main" : "divider",
                bgcolor: isActive ? "action.selected" : "background.paper",
                color: isActive ? "primary.main" : "text.secondary",
                fontWeight: isActive ? 700 : 550,
                // Not colour alone: the current chip is bold and underlined.
                textDecoration: isActive ? "underline" : "none",
                textUnderlineOffset: "4px",
                fontSize: 14,
              }}
            >
              {label}
            </ButtonBase>
          );
        })}
      </Box>

      {sections.map(({ id, title, description, Body, danger }) => (
        <AccountBlock key={id} id={id} title={title} description={description} danger={danger}>
          <Body />
        </AccountBlock>
      ))}
    </Box>
  );
}

export default AccountPage;
