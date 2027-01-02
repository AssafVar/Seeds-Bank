import React, { useEffect, useRef, useState } from "react";
import Box from "@mui/material/Box";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import AiResults from "../../components/home/AiResults";
import EmptyHome from "../../components/home/EmptyHome";
import HomeError from "../../components/home/HomeError";
import HomeHeader from "../../components/home/HomeHeader";
import HomeSkeleton from "../../components/home/HomeSkeleton";
import OfflineHome from "../../components/home/OfflineHome";
import ProjectsList from "../../components/home/ProjectsList";
import RecentActivity from "../../components/home/RecentActivity";
import ReferenceTeasers from "../../components/home/ReferenceTeasers";
import WorkSlot from "../../components/home/WorkSlot";
import InstallCard from "../../components/install/InstallCard";
import WaitingCard from "../../components/offline/WaitingCard";
import ProjectModal from "../../components/modals/ProjectModal";
import useAuth from "../../hooks/useAuth";
import useConnectivity from "../../hooks/useConnectivity";
import useHomeSummary from "../../hooks/useHomeSummary";

function AppHomePage() {
  const { activeUser } = useAuth();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  // A login that has run out (token gone, id kept for the offline window) must make no
  // call: it would get a 401. Home then shows what is on the phone instead.
  const expired = activeUser?.expired === true;
  const { status: connection } = useConnectivity();
  const offline = connection === "offline";
  const { status, data, retry } = useHomeSummary(expired ? null : activeUser?.userId);
  const [modalOpen, setModalOpen] = useState(false);
  const [now] = useState(() => new Date());
  const userName = activeUser?.userName;

  // Signal came back after Home failed to load without it: load it now.
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (wasOffline.current && !offline && !expired && status === "error") retry();
    wasOffline.current = offline;
  }, [offline, expired, status, retry]);

  let content;
  if (expired || (offline && !data)) {
    content = <OfflineHome />;
  } else if (status === "error") {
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
          <AiResults runs={data.aiRuns} />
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
      <WaitingCard />
      <InstallCard />
      {content}
      {modalOpen && <ProjectModal isOpenModal={modalOpen} handleModal={() => setModalOpen(false)} onCreated={retry} />}
    </Box>
  );
}

export default AppHomePage;
