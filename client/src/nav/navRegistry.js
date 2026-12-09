import { matchPath } from "react-router-dom";
import HomeOutlinedIcon from "@mui/icons-material/HomeOutlined";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import GrassIcon from "@mui/icons-material/Grass";
import ScienceOutlinedIcon from "@mui/icons-material/ScienceOutlined";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import LeaderboardOutlinedIcon from "@mui/icons-material/LeaderboardOutlined";
import AccountTreeOutlinedIcon from "@mui/icons-material/AccountTreeOutlined";
import NewspaperIcon from "@mui/icons-material/Newspaper";
import CloudOutlinedIcon from "@mui/icons-material/CloudOutlined";
import PersonOutlineIcon from "@mui/icons-material/PersonOutline";
import AdminPanelSettingsOutlinedIcon from "@mui/icons-material/AdminPanelSettingsOutlined";

// The single source for every navigation surface: the desktop rail, the phone
// bottom bar, the More sheet and the project section tabs. Adding a screen is
// one entry here.
//
// Entry: { id, label, icon, to, group, match, surfaces: {rail, bottom, more},
//          visible: ({ user }) => boolean, built }
// - group: "main" | "work" | "reference" | "admin" (rail section)
// - match: { path, end } passed to react-router's matchPath for the active state
// - built: false hides the entry until its screen exists
// `visible` is UI gating only; the server still enforces every rule.
const always = () => true;
const adminOnly = ({ user }) => Boolean(user?.isAdmin);

export const navEntries = [
  { id: "home", label: "Home", icon: HomeOutlinedIcon, to: "/app", group: "main",
    match: { path: "/app", end: true }, surfaces: { rail: true, bottom: true, more: false }, visible: always, built: true },
  { id: "projects", label: "Projects", icon: FolderOutlinedIcon, to: "/app/projects", group: "main",
    match: { path: "/app/projects", end: false }, surfaces: { rail: true, bottom: true, more: false }, visible: always, built: true },
  { id: "fields", label: "Fields", icon: GrassIcon, to: "/app/fields", group: "main",
    match: { path: "/app/fields", end: false }, surfaces: { rail: true, bottom: true, more: false }, visible: always, built: true },

  // Planned breeding screens. Hidden until each one ships.
  { id: "traits", label: "Traits", icon: ScienceOutlinedIcon, to: "/app/traits", group: "work",
    match: { path: "/app/traits", end: false }, surfaces: { rail: true, bottom: false, more: false }, visible: always, built: false },
  { id: "observations", label: "Observations", icon: VisibilityOutlinedIcon, to: "/app/observations", group: "work",
    match: { path: "/app/observations", end: false }, surfaces: { rail: true, bottom: false, more: false }, visible: always, built: false },
  { id: "rank", label: "Rank & select", icon: LeaderboardOutlinedIcon, to: "/app/rank", group: "work",
    match: { path: "/app/rank", end: false }, surfaces: { rail: true, bottom: false, more: false }, visible: always, built: false },
  { id: "crosses", label: "Crosses & pedigree", icon: AccountTreeOutlinedIcon, to: "/app/crosses", group: "work",
    match: { path: "/app/crosses", end: false }, surfaces: { rail: true, bottom: false, more: false }, visible: always, built: false },

  // These leave the app shell for the public site.
  { id: "news", label: "News", icon: NewspaperIcon, to: "/app/news", group: "reference",
    match: { path: "/app/news", end: false }, surfaces: { rail: true, bottom: false, more: true }, visible: always, built: true },
  { id: "climate", label: "Climate", icon: CloudOutlinedIcon, to: "/app/climate", group: "reference",
    match: { path: "/app/climate", end: false }, surfaces: { rail: true, bottom: false, more: true }, visible: always, built: true },

  { id: "account", label: "Account", icon: PersonOutlineIcon, to: "/app/account", group: "account",
    match: { path: "/app/account", end: false }, surfaces: { rail: false, bottom: false, more: true }, visible: always, built: true },
  { id: "admin", label: "Admin", icon: AdminPanelSettingsOutlinedIcon, to: "/app/admin", group: "admin",
    match: { path: "/app/admin", end: false }, surfaces: { rail: true, bottom: false, more: true }, visible: adminOnly, built: true },
];

// Sections of a project page: { id, label, path } where path is the URL
// segment after /app/projects/:projectId/. The Plants tab is now "Lines & populations"; the path stays `lines`.
export const projectSections = [
  { id: "lines", label: "Lines & populations", path: "lines", built: true },
  { id: "fields", label: "Fields", path: "fields", built: true },
  { id: "varieties", label: "Varieties", path: "varieties", built: true },
  { id: "traits", label: "Traits", path: "traits", built: true },
  { id: "inventory", label: "Inventory", path: "inventory", built: true },
];

const select = (surface) => (user, entries = navEntries) =>
  entries.filter((e) => e.built && e.surfaces?.[surface] && e.visible({ user }));

export const getRailItems = select("rail");
export const getBottomTabs = select("bottom");
export const getMoreItems = select("more");

export const getProjectSections = (sections = projectSections) => sections.filter((s) => s.built);

export const isEntryActive = (entry, pathname) => Boolean(matchPath(entry.match, pathname));

// Rail groups in display order; "account" has no rail surface so it never shows there.
export const RAIL_GROUPS = [
  { id: "main", label: null },
  { id: "work", label: "Breeding" },
  { id: "reference", label: "Reference" },
  { id: "admin", label: "Admin" },
];
