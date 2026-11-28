import React, { useState } from "react";
import { Link as RouterLink, useLocation } from "react-router-dom";
import BottomNavigation from "@mui/material/BottomNavigation";
import BottomNavigationAction from "@mui/material/BottomNavigationAction";
import Box from "@mui/material/Box";
import Divider from "@mui/material/Divider";
import Drawer from "@mui/material/Drawer";
import List from "@mui/material/List";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Paper from "@mui/material/Paper";
import Switch from "@mui/material/Switch";
import DarkModeOutlinedIcon from "@mui/icons-material/DarkModeOutlined";
import LanguageIcon from "@mui/icons-material/Language";
import LogoutIcon from "@mui/icons-material/Logout";
import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import useAuth from "../hooks/useAuth";
import useColorMode from "../hooks/useColorMode";
import { getBottomTabs, getMoreItems, isEntryActive } from "../nav/navRegistry";
import { BOTTOM_NAV_HEIGHT, TOUCH_TARGET } from "./constants";
import useSignOut from "./useSignOut";

// Phone navigation: Home, Projects, Fields and a More sheet. `tabs` and
// `moreItems` can be injected; by default they come from the nav registry.
function BottomNav({ tabs, moreItems }) {
  const { activeUser } = useAuth();
  const { mode, toggleMode } = useColorMode();
  const signOut = useSignOut();
  const { pathname } = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);

  const bottomTabs = tabs ?? getBottomTabs(activeUser);
  const sheetItems = moreItems ?? getMoreItems(activeUser);

  const activeTab = bottomTabs.find((t) => isEntryActive(t, pathname));
  const moreActive = moreOpen || (!activeTab && sheetItems.some((i) => isEntryActive(i, pathname)));
  const value = moreActive ? "more" : activeTab?.id ?? false;

  return (
    <>
      <Paper
        component="nav"
        aria-label="Main navigation"
        square
        elevation={0}
        sx={{
          position: "fixed",
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: (theme) => theme.zIndex.appBar,
          borderTop: "1px solid var(--color-divider)",
          pb: "env(safe-area-inset-bottom)",
        }}
      >
        <BottomNavigation showLabels value={value} sx={{ height: BOTTOM_NAV_HEIGHT, bgcolor: "transparent" }}>
          {bottomTabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <BottomNavigationAction
                key={tab.id}
                value={tab.id}
                label={tab.label}
                icon={<Icon />}
                component={RouterLink}
                to={tab.to}
                aria-current={value === tab.id ? "page" : undefined}
                sx={{ minWidth: 0, minHeight: TOUCH_TARGET }}
              />
            );
          })}
          <BottomNavigationAction
            value="more"
            label="More"
            icon={<MoreHorizIcon />}
            onClick={() => setMoreOpen(true)}
            aria-haspopup="dialog"
            sx={{ minWidth: 0, minHeight: TOUCH_TARGET }}
          />
        </BottomNavigation>
      </Paper>

      <Drawer
        anchor="bottom"
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        PaperProps={{
          "aria-label": "More",
          sx: { borderTopLeftRadius: 12, borderTopRightRadius: 12, pb: "env(safe-area-inset-bottom)", backgroundImage: "none" },
        }}
      >
        <Box>
          <List aria-label="More">
            {sheetItems.map((item) => {
              const Icon = item.icon;
              return (
                <ListItemButton
                  key={item.id}
                  component={RouterLink}
                  to={item.to}
                  onClick={() => setMoreOpen(false)}
                  selected={isEntryActive(item, pathname)}
                  sx={{ minHeight: TOUCH_TARGET }}
                >
                  <ListItemIcon><Icon /></ListItemIcon>
                  <ListItemText primary={item.label} />
                </ListItemButton>
              );
            })}
            <ListItemButton component={RouterLink} to="/welcome" onClick={() => setMoreOpen(false)} sx={{ minHeight: TOUCH_TARGET }}>
              <ListItemIcon><LanguageIcon /></ListItemIcon>
              <ListItemText primary="Home site" />
            </ListItemButton>
            <Divider />
            <ListItemButton role="switch" aria-checked={mode === "dark"} onClick={toggleMode} sx={{ minHeight: TOUCH_TARGET }}>
              <ListItemIcon><DarkModeOutlinedIcon /></ListItemIcon>
              <ListItemText primary="Dark mode" />
              <Switch edge="end" checked={mode === "dark"} tabIndex={-1} aria-hidden sx={{ pointerEvents: "none" }} />
            </ListItemButton>
            <ListItemButton
              onClick={() => {
                setMoreOpen(false);
                signOut();
              }}
              sx={{ minHeight: TOUCH_TARGET }}
            >
              <ListItemIcon><LogoutIcon /></ListItemIcon>
              <ListItemText primary="Sign out" />
            </ListItemButton>
          </List>
        </Box>
      </Drawer>
    </>
  );
}

export default BottomNav;
