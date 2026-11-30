import AccountTreeIcon from "@mui/icons-material/AccountTree";
import VerifiedIcon from "@mui/icons-material/Verified";
import CallSplitIcon from "@mui/icons-material/CallSplit";
import WbSunnyIcon from "@mui/icons-material/WbSunny";
import DevicesIcon from "@mui/icons-material/Devices";
import InsightsIcon from "@mui/icons-material/Insights";

// What Seeds Bank does, in the order shown. The landing page shows the first
// four as short cards; the About page shows all of them in full.
export const CAPABILITIES = [
  {
    icon: AccountTreeIcon,
    title: "Pedigree and trait tracking",
    description:
      "Keep a full record of each plant's pedigree, genotype and phenotype, and trace its lineage generation by generation.",
  },
  {
    icon: VerifiedIcon,
    title: "Purity detection",
    description:
      "Once a line's traits stay the same across a couple of generations, it is flagged as stable, so you know which lines are ready to breed from.",
  },
  {
    icon: CallSplitIcon,
    title: "Crossing tool",
    description:
      "Pick any two plants in a project and cross them. A new record is created with both parents tracked, ready to fill in as it grows.",
  },
  {
    icon: WbSunnyIcon,
    title: "Climate explorer",
    description:
      "Look up hourly temperature, precipitation and vapor pressure deficit for any location to plan around real growing conditions.",
  },
  {
    icon: DevicesIcon,
    title: "Works on any device",
    description: "A full table at your desk, stacked cards in the field on your phone.",
  },
  {
    icon: InsightsIcon,
    title: "Health and performance records",
    description:
      "Track disease resistance, environmental tolerance, yield and growth rate next to every plant.",
  },
];
