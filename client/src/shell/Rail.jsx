import React, { useState } from "react";
import { Link as RouterLink, useLocation } from "react-router-dom";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Drawer from "@mui/material/Drawer";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import useAuth from "../hooks/useAuth";
import { RAIL_GROUPS, getRailItems, isEntryActive } from "../nav/navRegistry";
import { RAIL_WIDTH, RAIL_WIDTH_COLLAPSED, TOUCH_TARGET } from "./constants";
import SeedsBankLogo from "./SeedsBank.png";
import UserMenu from "./UserMenu";
import useRail from "./useRail";

function RailItem({ item, expanded, active, onNavigate }) {
  const Icon = item.icon;
  const link = (
    <ButtonBase
      component={RouterLink}
      to={item.to}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      aria-label={expanded ? undefined : item.label}
      sx={{
        width: "100%",
        minHeight: TOUCH_TARGET,
        justifyContent: expanded ? "flex-start" : "center",
        gap: 1.5,
        px: expanded ? 1.5 : 0,
        borderRadius: 1,
        color: active ? "primary.main" : "text.primary",
        bgcolor: active ? "var(--color-primary-tint)" : "transparent",
        fontWeight: active ? 650 : 500,
        fontSize: "0.875rem",
        "&:hover": { bgcolor: active ? "var(--color-primary-tint)" : "var(--color-surface-2)" },
      }}
    >
      <Icon fontSize="small" />
      {expanded && <span>{item.label}</span>}
    </ButtonBase>
  );
  return expanded ? link : <Tooltip title={item.label} placement="right">{link}</Tooltip>;
}

function initialOf(user) {
  const source = user?.userName || user?.email || "";
  return source ? source.trim().charAt(0).toUpperCase() : "?";
}

// The rail's content. `expanded` decides whether labels show. `onNavigate` lets
// the overlay close itself when a link is followed.
function RailContent({ items, expanded, onToggle, onNavigate, toggleControls }) {
  const { activeUser } = useAuth();
  const { pathname } = useLocation();
  const [menuAnchor, setMenuAnchor] = useState(null);

  const toggleLabel = expanded ? "Collapse sidebar" : "Expand sidebar";
  const toggleButton = (
    <ButtonBase
      onClick={onToggle}
      aria-expanded={expanded}
      aria-controls={toggleControls}
      aria-label={toggleLabel}
      sx={{
        width: "100%",
        minHeight: TOUCH_TARGET,
        justifyContent: expanded ? "flex-start" : "center",
        gap: 1.5,
        px: expanded ? 1.5 : 0,
        borderRadius: 1,
        color: "text.secondary",
        fontSize: "0.875rem",
        "&:hover": { bgcolor: "var(--color-surface-2)" },
      }}
    >
      {expanded ? <ChevronLeftIcon fontSize="small" /> : <ChevronRightIcon fontSize="small" />}
      {expanded && (
        <>
          <span>Collapse</span>
          <Box component="kbd" aria-hidden sx={{ ml: "auto", fontFamily: "inherit", fontSize: "0.75rem", border: "1px solid var(--color-divider)", borderRadius: 0.5, px: 0.75 }}>
            [
          </Box>
        </>
      )}
    </ButtonBase>
  );

  return (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%", p: expanded ? 1.5 : 1 }}>
      <Box
        component={RouterLink}
        to="/app"
        onClick={onNavigate}
        aria-label={expanded ? undefined : "Seeds Bank home"}
        sx={{ display: "flex", alignItems: "center", gap: 1.5, minHeight: TOUCH_TARGET, px: expanded ? 1.5 : 0, justifyContent: expanded ? "flex-start" : "center", color: "text.primary", textDecoration: "none", mb: 1, borderRadius: 1, "&:focus-visible": { outline: "2px solid var(--color-primary)", outlineOffset: 2 } }}
      >
        <img src={SeedsBankLogo} alt="" width={28} height={28} style={{ objectFit: "contain" }} />
        {expanded && <Typography component="span" sx={{ fontWeight: 650 }}>Seeds Bank</Typography>}
      </Box>

      <Box component="nav" aria-label="Main navigation" sx={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
        {RAIL_GROUPS.map((group) => {
          const groupItems = items.filter((i) => i.group === group.id);
          if (!groupItems.length) return null;
          return (
            <Box key={group.id} role="group" aria-label={group.label || "Main"} sx={{ mb: 1 }}>
              {group.label && (
                expanded ? (
                  <Typography variant="caption" sx={{ display: "block", px: 1.5, py: 0.5, color: "text.secondary", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em" }}>
                    {group.label}
                  </Typography>
                ) : (
                  <Box aria-hidden sx={{ borderTop: "1px solid var(--color-divider)", my: 1, mx: 0.5 }} />
                )
              )}
              {groupItems.map((item) => (
                <RailItem key={item.id} item={item} expanded={expanded} active={isEntryActive(item, pathname)} onNavigate={onNavigate} />
              ))}
            </Box>
          );
        })}
      </Box>

      <Box sx={{ borderTop: "1px solid var(--color-divider)", pt: 1, display: "flex", flexDirection: "column", gap: 0.5 }}>
        {expanded ? toggleButton : <Tooltip title="Expand sidebar  [" placement="right">{toggleButton}</Tooltip>}
        <ButtonBase
          onClick={(e) => setMenuAnchor(e.currentTarget)}
          aria-label="Account menu"
          aria-haspopup="menu"
          aria-expanded={Boolean(menuAnchor)}
          sx={{ width: "100%", minHeight: TOUCH_TARGET, justifyContent: expanded ? "flex-start" : "center", gap: 1.5, px: expanded ? 1 : 0, borderRadius: 1, "&:hover": { bgcolor: "var(--color-surface-2)" } }}
        >
          <Avatar sx={{ width: 28, height: 28, fontSize: "0.8125rem", bgcolor: "primary.main", color: "primary.contrastText" }}>
            {initialOf(activeUser)}
          </Avatar>
          {expanded && (
            <Typography component="span" noWrap sx={{ fontSize: "0.875rem", minWidth: 0 }}>
              {activeUser?.userName || activeUser?.email || "Account"}
            </Typography>
          )}
        </ButtonBase>
      </Box>

      <UserMenu
        anchorEl={menuAnchor}
        open={Boolean(menuAnchor)}
        onClose={() => setMenuAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "bottom", horizontal: "left" }}
      />
    </Box>
  );
}

// Desktop navigation rail. `items` can be injected (tests, previews); by
// default it reads the nav registry for the signed-in user.
function Rail({ items }) {
  const { activeUser } = useAuth();
  const railItems = items ?? getRailItems(activeUser);
  const { collapsed, isWide, overlayOpen, toggle, closeOverlay } = useRail();
  const width = collapsed ? RAIL_WIDTH_COLLAPSED : RAIL_WIDTH;

  return (
    <>
      <Box
        id="app-rail"
        sx={{
          flex: "none",
          width,
          position: "sticky",
          top: 0,
          height: "100vh",
          boxSizing: "border-box",
          borderRight: "1px solid var(--color-divider)",
          bgcolor: "background.paper",
          transition: "width 0.15s",
          "@media (prefers-reduced-motion: reduce)": { transition: "none" },
        }}
      >
        <RailContent items={railItems} expanded={!collapsed} onToggle={toggle} toggleControls="app-rail" />
      </Box>
      {!isWide && (
        <Drawer
          variant="temporary"
          anchor="left"
          open={overlayOpen}
          onClose={closeOverlay}
          PaperProps={{ sx: { width: RAIL_WIDTH, bgcolor: "background.paper", backgroundImage: "none" } }}
        >
          <RailContent items={railItems} expanded onToggle={closeOverlay} onNavigate={closeOverlay} />
        </Drawer>
      )}
    </>
  );
}

export default Rail;
