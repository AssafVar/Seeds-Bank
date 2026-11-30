import React, { useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import useProjectPedigree from "../../hooks/useProjectPedigree.js";
import PlantsTab from "./PlantsTab.jsx";
import VarietiesSection from "./VarietiesSection.jsx";

const DESKTOP_PAGE_SIZE = 25;
const PHONE_PAGE_SIZE = 20;

// A section of a project page. The header, tabs and the overview load come from
// ProjectLayout through the outlet context. `section` is "lines" (the plants)
// or "varieties".
function ProjectItem({ section = "lines" }) {
  const { userId, projectId, overview } = useOutletContext();
  const [desktopPageSize, setDesktopPageSize] = useState(DESKTOP_PAGE_SIZE);
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const pageSize = isMobile ? PHONE_PAGE_SIZE : desktopPageSize;

  const pedigree = useProjectPedigree({ userId, projectId, pageSize, overview });

  return (
    <>
      {section === "lines" && (
        <PlantsTab pedigree={pedigree} userId={userId} projectId={projectId} pageSize={pageSize} onPageSize={setDesktopPageSize} />
      )}
      {section === "varieties" && <VarietiesSection userId={userId} projectId={projectId} />}
    </>
  );
}

export default ProjectItem;
