import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Divider from "@mui/material/Divider";
import ListItemIcon from "@mui/material/ListItemIcon";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Switch from "@mui/material/Switch";
import PersonOutlineIcon from "@mui/icons-material/PersonOutline";
import AdminPanelSettingsOutlinedIcon from "@mui/icons-material/AdminPanelSettingsOutlined";
import LanguageIcon from "@mui/icons-material/Language";
import DarkModeOutlinedIcon from "@mui/icons-material/DarkModeOutlined";
import LogoutIcon from "@mui/icons-material/Logout";
import useAuth from "../hooks/useAuth";
import useColorMode from "../hooks/useColorMode";
import useSignOut from "./useSignOut";
import { TOUCH_TARGET } from "./constants";

// The account menu shared by the rail's avatar (and anything else that needs it):
// Account, Admin (admins only), Home site, dark mode, Sign out.
function UserMenu({ anchorEl, open, onClose, anchorOrigin, transformOrigin }) {
  const { activeUser } = useAuth();
  const { mode, toggleMode } = useColorMode();
  const signOut = useSignOut();
  const itemSx = { minHeight: TOUCH_TARGET };

  return (
    <Menu
      anchorEl={anchorEl}
      open={open}
      onClose={onClose}
      anchorOrigin={anchorOrigin}
      transformOrigin={transformOrigin}
      MenuListProps={{ "aria-label": "Account menu" }}
    >
      <MenuItem component={RouterLink} to="/app/account" onClick={onClose} sx={itemSx}>
        <ListItemIcon><PersonOutlineIcon fontSize="small" /></ListItemIcon>
        Account
      </MenuItem>
      {activeUser?.isAdmin && (
        <MenuItem component={RouterLink} to="/app/admin" onClick={onClose} sx={itemSx}>
          <ListItemIcon><AdminPanelSettingsOutlinedIcon fontSize="small" /></ListItemIcon>
          Admin
        </MenuItem>
      )}
      <MenuItem component={RouterLink} to="/welcome" onClick={onClose} sx={itemSx}>
        <ListItemIcon><LanguageIcon fontSize="small" /></ListItemIcon>
        Home site
      </MenuItem>
      <MenuItem role="menuitemcheckbox" aria-checked={mode === "dark"} onClick={toggleMode} sx={itemSx}>
        <ListItemIcon><DarkModeOutlinedIcon fontSize="small" /></ListItemIcon>
        Dark mode
        <Switch size="small" checked={mode === "dark"} tabIndex={-1} aria-hidden sx={{ ml: "auto", pointerEvents: "none" }} />
      </MenuItem>
      <Divider />
      <MenuItem
        onClick={() => {
          onClose();
          signOut();
        }}
        sx={itemSx}
      >
        <ListItemIcon><LogoutIcon fontSize="small" /></ListItemIcon>
        Sign out
      </MenuItem>
    </Menu>
  );
}

export default UserMenu;
