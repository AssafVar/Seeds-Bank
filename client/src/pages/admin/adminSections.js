import PhotoLibraryOutlinedIcon from "@mui/icons-material/PhotoLibraryOutlined";
import ArticleOutlinedIcon from "@mui/icons-material/ArticleOutlined";
import GrassOutlinedIcon from "@mui/icons-material/GrassOutlined";
import GroupsOutlinedIcon from "@mui/icons-material/GroupsOutlined";
import HomeOutlinedIcon from "@mui/icons-material/HomeOutlined";
import HomeContentSection from "./sections/HomeContentSection.jsx";
import GallerySection from "./sections/GallerySection.jsx";
import NewsSection from "./sections/NewsSection.jsx";
import VarietiesSection from "./sections/VarietiesSection.jsx";
import WorkersSection from "./sections/WorkersSection.jsx";
import { getNews, getSiteContent, getVegetableVarieties, getWorkers } from "../../services/serverCalls";

// The one list of admin sections: the overview cards, the breadcrumb and the
// section page all read it. count() resolves to a number, or undefined when the
// list could not be loaded (the getters swallow errors); sections with no count
// (the home page content form) leave it out and have no Add shortcut.
const lengthOf = (list) => (Array.isArray(list) ? list.length : undefined);

export const ADMIN_SECTIONS = [
  {
    id: "content",
    label: "Home page content",
    icon: HomeOutlinedIcon,
    description: "The description, contact details and video on the landing page.",
    Component: HomeContentSection,
  },
  {
    id: "gallery",
    label: "Picture gallery",
    noun: "photo",
    nouns: "photos",
    icon: PhotoLibraryOutlinedIcon,
    description: "Photos shown in the landing page gallery.",
    addLabel: "Upload photo",
    Component: GallerySection,
    count: async () => lengthOf((await getSiteContent())?.images),
  },
  {
    id: "news",
    label: "News posts",
    noun: "post",
    nouns: "posts",
    icon: ArticleOutlinedIcon,
    description: "Announcements for every signed-in and public visitor.",
    addLabel: "New post",
    Component: NewsSection,
    count: async () => lengthOf(await getNews()),
  },
  {
    id: "varieties",
    label: "Vegetable varieties",
    noun: "variety",
    nouns: "varieties",
    icon: GrassOutlinedIcon,
    description: "Spacing, water and seed figures behind every materials estimate.",
    addLabel: "New variety",
    Component: VarietiesSection,
    count: async () => lengthOf(await getVegetableVarieties()),
  },
  {
    id: "workers",
    label: "Workers",
    noun: "worker",
    nouns: "workers",
    icon: GroupsOutlinedIcon,
    description: "The shared roster used to log hours against a field.",
    addLabel: "New worker",
    Component: WorkersSection,
    count: async () => lengthOf(await getWorkers()),
  },
];

export const findAdminSection = (id) => ADMIN_SECTIONS.find((section) => section.id === id) ?? null;
