import React, { useState } from "react";
import Box from "@mui/material/Box";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import EmptyHome from "../../components/home/EmptyHome";
import HomeError from "../../components/home/HomeError";
import HomeHeader from "../../components/home/HomeHeader";
import HomeSkeleton from "../../components/home/HomeSkeleton";
import ProjectsList from "../../components/home/ProjectsList";
import RecentActivity from "../../components/home/RecentActivity";
import ReferenceTeasers from "../../components/home/ReferenceTeasers";
import WorkSlot from "../../components/home/WorkSlot";
import ProjectModal from "../../components/modals/ProjectModal";
import useAuth from "../../hooks/useAuth";
import useHomeSummary from "../../hooks/useHomeSummary";

function AppHomePage() {
  const { activeUser } = useAuth();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const { status, data, retry } = useHomeSummary(activeUser?.userId);
  const [modalOpen, setModalOpen] = useState(false);
  const [now] = useState(() => new Date());
  const userName = activeUser?.userName;

  const closeModal = () => {
    setModalOpen(false);
    retry();
  };

  let content;
  if (status === "error") {
    content = <HomeError onRetry={retry} />;
  } else if (!data) {
    content = <HomeSkeleton />;
  } else if (data.projectCount === 0) {
    content = <EmptyHome userName={userName} onNewProject={() => setModalOpen(true)} />;
  } else {
    content = (
      <Box sx={{ display: "grid", gap: 3.5, gridTemplateColumns: isMobile ? "minmax(0,1fr)" : "minmax(0,1fr) 320px", alignItems: "start" }}>
        <Box sx={{ minWidth: 0 }}>
          <HomeHeader now={now} userName={userName} summary={data} isMobile={isMobile} onNewProject={() => setModalOpen(true)} />
          <ProjectsList projects={data.projects} projectCount={data.projectCount} isMobile={isMobile} now={now} />
          <RecentActivity activity={data.recentActivity} now={now} />
        </Box>
        <Box component="aside" sx={{ display: "grid", gap: 3, alignContent: "start" }}>
          <ReferenceTeasers />
          <WorkSlot work={data.work} />
        </Box>
      </Box>
    );
  }

  return (
    <Box>
      {content}
      {modalOpen && <ProjectModal isOpenModal={modalOpen} handleModal={closeModal} />}
    </Box>
  );
}

export default AppHomePage;
