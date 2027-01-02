import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link as RouterLink, useParams, useSearchParams } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Breadcrumbs from "@mui/material/Breadcrumbs";
import Button from "@mui/material/Button";
import LinearProgress from "@mui/material/LinearProgress";
import Skeleton from "@mui/material/Skeleton";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useTheme } from "@mui/material/styles";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import RefreshIcon from "@mui/icons-material/Refresh";
import TuneIcon from "@mui/icons-material/Tune";
import { aiPath } from "../../components/ai/AiGroupButton.jsx";
import GroupCards from "../../components/ai/GroupCards.jsx";
import GroupMembers from "../../components/ai/GroupMembers.jsx";
import { TraitToggles } from "../../components/ai/GroupParts.jsx";
import GroupsTable from "../../components/ai/GroupsTable.jsx";
import Toast, { useToast } from "../../components/common/Toast.jsx";
import PlantDetailDialog from "../../components/projects/PlantDetailDialog.jsx";
import useAiGroups from "../../hooks/useAiGroups";
import useAuth from "../../hooks/useAuth";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import useProjectOverview from "../../hooks/useProjectOverview";
import useProjectTraits from "../../hooks/useProjectTraits";
import { GROUPS_STEP, MAX_GROUP_TRAITS, UNSURE, findGroup, groupTitle, missingLine, parseGroupView, toggleTrait } from "../../libs/aiGroups";
import { plantsWord } from "../../libs/aiPopulation";
import { isIdParam, populationLabel } from "../../libs/selection";
import { getPlant } from "../../services/serverCalls";
import { focusRing } from "../../styles/offlineStyle";
import { srOnlySx } from "../../styles/selectionStyle";
import NotFoundPage from "../notFound/NotFoundPage.jsx";

const ERROR_COPY = {
  rate: "You are going a bit fast. Wait a moment, then try again.",
  failed: "Could not load the groups. Check your connection and try again.",
};

// /app/projects/:projectId/populations/:populationId/groups
// The plants of a population grouped by what the AI saw: cards (phone and desktop) or a table (desktop). Open a group
// to mark its plants Keep, Maybe or Discard. The chosen traits, the open group and the view are in the URL, so Back
// and a reload keep them.
export default function AiGroupsPage() {
  const { projectId, populationId } = useParams();
  if (!isIdParam(populationId)) return <NotFoundPage inApp />;
  return <AiGroups key={`${projectId}|${populationId}`} projectId={projectId} populationId={Number(populationId)} />;
}

function AiGroups({ projectId, populationId }) {
  const { activeUser } = useAuth();
  const userId = activeUser?.userId;
  const theme = useTheme();
  const isDesktop = useMediaQuery(theme.breakpoints.up("md"));
  useDocumentTitle("Groups");

  const [params, setParams] = useSearchParams();
  const view = parseGroupView(params);
  const table = isDesktop && view.view === "table";

  const overview = useProjectOverview({ userId, projectId });
  const projectTraits = useProjectTraits({ userId, projectId });
  const groups = useAiGroups({ userId, projectId, populationId, traitIds: view.traitIds });
  const { data, reload } = groups;

  const [showN, setShowN] = useState(GROUPS_STEP);
  const [barHost, setBarHost] = useState(null);
  const [version, setVersion] = useState(0);
  const [sheet, setSheet] = useState(null); // { plant, order: plant ids }
  const [note, setNote] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const { toast, showToast, closeToast } = useToast();
  const rootRef = useRef(null);
  const asked = useRef(0);

  const line = overview.lines.find((l) => (l.populations ?? []).some((p) => p.id === populationId));
  const population = line?.populations.find((p) => p.id === populationId);
  const projectPath = `/app/projects/${encodeURIComponent(projectId)}`;
  const traits = useMemo(() => data?.traits ?? [], [data]);
  // What the person chose shows at once; the groups follow when the server has answered.
  const chosenIds = view.traitIds ?? data?.traitIds ?? [];

  const update = (changes, options) => {
    const next = new URLSearchParams(params);
    Object.entries(changes).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    setParams(next, options);
  };

  const onToggleTrait = (id) => {
    const result = toggleTrait(traits, chosenIds, id);
    if (result.refused) {
      setNote(result.refused === "last" ? "Keep at least one trait to group by." : `You can group by up to ${MAX_GROUP_TRAITS} traits. Turn one off first.`);
      return;
    }
    setNote("");
    setShowN(GROUPS_STEP);
    update({ traits: result.ids.join(","), group: null }, { replace: true });
  };

  // Opening a card moves focus to the group's heading, and going back returns it to the card.
  const openInCards = table ? null : view.group;
  const lastOpen = useRef(openInCards);
  const ready = Boolean(data);
  useEffect(() => {
    const before = lastOpen.current;
    if (!ready || before === openInCards) return;
    lastOpen.current = openInCards;
    const root = rootRef.current;
    if (openInCards) root?.querySelector("[data-group-heading]")?.focus();
    else [...(root?.querySelectorAll("[data-group]") ?? [])].find((el) => el.dataset.group === before)?.focus();
  }, [openInCards, ready]);

  const openGroup = (key) => update({ group: key }, { replace: table });
  const closeGroup = () => update({ group: null });

  // Both the groups and the plants of the open one.
  const readAgain = () => {
    setVersion((n) => n + 1);
    reload();
  };

  // ---- the plant sheet ----
  const openPlant = async (plantId, order) => {
    const mine = ++asked.current;
    try {
      const plant = await getPlant(userId, projectId, plantId);
      if (mine === asked.current) setSheet({ plant, order });
    } catch (err) {
      if (mine !== asked.current) return;
      if (err?.response?.status === 404) {
        showToast("That plant no longer exists.", "error");
        readAgain();
      } else showToast("Could not open the plant. Check your connection and try again.", "error");
    }
  };
  const refreshPlant = async (plantId) => {
    try {
      const fresh = await getPlant(userId, projectId, plantId);
      setSheet((s) => (s?.plant.plantId === plantId ? { ...s, plant: fresh } : s));
    } catch (err) {
      // The sheet keeps what it shows; the groups are read again when it closes.
    }
  };
  // A value accepted or changed in the sheet can move the plant to another group: read both again once it closes, so
  // Previous and Next keep their order while it is open.
  const closeSheet = () => {
    asked.current += 1;
    setSheet(null);
    readAgain();
  };
  const at = sheet ? sheet.order.indexOf(sheet.plant.plantId) : -1;

  const notFound = groups.error === "gone" || (overview.status === "ready" && !population);
  if (notFound) return <NotFoundPage inApp />;

  const members = (key) => (
    <GroupMembers
      key={`${data.traitIds.join(",")}|${key}`}
      userId={userId}
      projectId={projectId}
      populationId={populationId}
      traitIds={data.traitIds}
      traits={traits}
      groupKey={key}
      barHost={barHost}
      version={version}
      onOpenPlant={openPlant}
      onChanged={reload}
      onUndone={readAgain}
      showToast={showToast}
      announce={setAnnouncement}
    />
  );

  const allGroups = (
    <Button startIcon={<ArrowBackIcon />} onClick={closeGroup} sx={{ minHeight: 44, justifySelf: "start", ...focusRing }}>All groups</Button>
  );

  let body;
  if (!data && groups.phase === "loading") {
    body = (
      <Box aria-busy="true" sx={{ display: "grid", gap: 2 }}>
        <Skeleton variant="rounded" height={120} />
        <Skeleton variant="rounded" height={220} />
      </Box>
    );
  } else if (groups.error === "traits") {
    body = (
      <Alert severity="warning" action={<Button color="inherit" onClick={() => update({ traits: null, group: null }, { replace: true })} sx={{ minHeight: 44 }}>Show the groups</Button>}>
        One of the traits you grouped by can no longer be used. Start again from the usual traits.
      </Alert>
    );
  } else if (!data) {
    body = <Alert severity="error" action={<Button color="inherit" onClick={reload} sx={{ minHeight: 44 }}>Try again</Button>}>{ERROR_COPY[groups.error] ?? ERROR_COPY.failed}</Alert>;
  } else if (traits.length === 0) {
    body = (
      <Alert severity="info" action={<Button color="inherit" component={RouterLink} to={aiPath(projectId, populationId)} sx={{ minHeight: 44 }}>Group with AI</Button>}>
        There are no groups yet. The AI first finds the traits that differ between these plants.
      </Alert>
    );
  } else if (openInCards) {
    const group = findGroup(data, openInCards);
    body = (
      <Box sx={{ display: "grid", gap: 2, minWidth: 0 }}>
        {allGroups}
        <Box>
          <Typography data-group-heading tabIndex={-1} variant="h6" component="h2" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>{group ? groupTitle(group, traits) : "This group is gone"}</Typography>
          <Typography color="text.secondary">
            {!group
              ? "Its plants moved to other groups."
              : group.key === UNSURE
                ? `${plantsWord(group.plantCount)} with no value yet for at least one trait: ${missingLine(data.unsure, traits)}. Open a plant to set the value yourself.`
                : group.isOther
                  ? `${plantsWord(group.plantCount)} from the smallest groups.`
                  : `${plantsWord(group.plantCount)} with the same values.`}
          </Typography>
        </Box>
        {group && members(group.key)}
      </Box>
    );
  } else {
    const shown = data.groups.slice(0, showN);
    const rest = data.groups.length - shown.length;
    const grouped = data.totalPlants - data.unsure.plantCount;
    const none = data.traitIds.length === 0;
    const names = traits.filter((t) => data.traitIds.includes(t.id)).map((t) => t.name).join(", ");
    const openKey = table && view.group && findGroup(data, view.group) ? view.group : null;
    body = (
      <Box sx={{ display: "grid", gap: 2, minWidth: 0 }}>
        <Box component="section" aria-labelledby="groups-summary" sx={{ border: 1, borderColor: "divider", borderRadius: 2, p: 2, display: "grid", gap: 1.5, bgcolor: "background.paper" }}>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, alignItems: "flex-start" }}>
            <Box sx={{ flex: "1 1 240px", minWidth: 0 }}>
              <Typography id="groups-summary" variant="h6" component="h2" sx={{ fontWeight: 700 }}>
                {none
                  ? "Pick a trait to group by"
                  : `${plantsWord(grouped)} in ${data.groups.length} ${data.groups.length === 1 ? "group" : "groups"}${data.unsure.plantCount > 0 ? `, ${data.unsure.plantCount} unsure` : ""}`}
              </Typography>
              {!none && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>Grouped by {names}.</Typography>}
            </Box>
            <Button variant="outlined" startIcon={<TuneIcon />} component={RouterLink} to={`${projectPath}/traits`} sx={{ minHeight: 44, ...focusRing }}>Edit traits</Button>
          </Box>
          <Alert severity="info" icon={<AutoAwesomeOutlinedIcon />}>
            Values from the AI are not confirmed until you accept them, and ranking uses confirmed values only. Your Keep, Maybe and Discard choices are saved right away.
          </Alert>
          {data.scoring && (
            <Alert severity="info" action={<Button color="inherit" startIcon={<RefreshIcon />} onClick={reload} disabled={groups.refreshing} sx={{ minHeight: 44 }}>Refresh</Button>}>
              The AI is still scoring: {plantsWord(data.scoring.stillScoring)} to go. They show as unsure for now.
            </Alert>
          )}
        </Box>
        {!table && <TraitToggles traits={traits} chosenIds={chosenIds} onToggle={onToggleTrait} />}
        {note && <Alert severity="info" role="status">{note}</Alert>}
        {isDesktop && (
          <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 2 }}>
            <ToggleButtonGroup exclusive size="small" value={table ? "table" : "cards"} aria-label="View" onChange={(e, v) => v && update({ view: v === "table" ? "table" : null, group: null }, { replace: true })}>
              <ToggleButton value="cards" sx={{ minHeight: 44, px: 2 }}>Cards</ToggleButton>
              <ToggleButton value="table" sx={{ minHeight: 44, px: 2 }}>Table</ToggleButton>
            </ToggleButtonGroup>
            {table && <Typography variant="body2" color="text.secondary">Click a trait name to group by it or not. Click a group to see its plants.</Typography>}
          </Box>
        )}
        <Box sx={{ height: 4 }}>{groups.refreshing && <LinearProgress aria-label="Updating the groups" />}</Box>
        {groups.phase === "error" && (
          <Alert severity="warning" action={<Button color="inherit" onClick={reload} sx={{ minHeight: 44 }}>Try again</Button>}>Could not update the groups. These may be out of date.</Alert>
        )}
        {table ? (
          <GroupsTable data={none ? { ...data, unsure: { ...data.unsure, plantCount: 0 } } : data} shown={shown} chosenIds={chosenIds} openKey={openKey} onToggleTrait={onToggleTrait} onOpen={openGroup}>
            {openKey && members(openKey)}
          </GroupsTable>
        ) : (
          !none && <GroupCards data={data} shown={shown} userId={userId} projectId={projectId} onOpen={openGroup} />
        )}
        {rest > 0 && (
          <Button onClick={() => setShowN((n) => n + GROUPS_STEP)} sx={{ minHeight: 44, justifySelf: "center" }}>
            Show {Math.min(rest, GROUPS_STEP)} more {rest === 1 ? "group" : "groups"} ({rest} left)
          </Button>
        )}
      </Box>
    );
  }

  return (
    <Box ref={rootRef} sx={{ minWidth: 0, maxWidth: 1100 }}>
      <Box sx={{ display: "grid", gap: 1, mb: 2 }}>
        <Breadcrumbs aria-label="Breadcrumb">
          <Typography component={RouterLink} to="/app/projects" color="text.secondary" variant="body2">Projects</Typography>
          <Typography component={RouterLink} to={`${projectPath}/lines`} color="text.secondary" variant="body2" sx={{ overflowWrap: "anywhere" }}>{overview.headers?.project_name ?? "Project"}</Typography>
          <Typography component={RouterLink} to={aiPath(projectId, populationId)} color="text.secondary" variant="body2">Group with AI</Typography>
          <Typography variant="body2" color="text.primary">Groups</Typography>
        </Breadcrumbs>
        <Typography variant="h5" component="h1" sx={{ fontWeight: 700 }}>Groups</Typography>
        {population && <Typography color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{populationLabel(population, line)}</Typography>}
      </Box>
      {body}
      {/* The bar of the ticked plants is put here, outside the table, so it can stick to the bottom of the screen. */}
      <Box ref={setBarHost} sx={{ display: "contents" }} />
      <Box role="status" aria-live="polite" sx={srOnlySx}>{announcement}</Box>
      {sheet && (
        <PlantDetailDialog
          plant={sheet.plant}
          lineName={line?.name ?? ""}
          populationName={population?.name ?? ""}
          userId={userId}
          projectId={projectId}
          traits={projectTraits.traits}
          traitsStatus={projectTraits.status}
          onRetryTraits={projectTraits.retry}
          traitsPath={`${projectPath}/traits`}
          hasPrev={at > 0}
          hasNext={at >= 0 && at < sheet.order.length - 1}
          onNavigate={(dir) => {
            const next = sheet.order[at + dir];
            if (next) openPlant(next, sheet.order);
          }}
          onRefresh={() => refreshPlant(sheet.plant.plantId)}
          onStale={() => {
            projectTraits.reload();
            refreshPlant(sheet.plant.plantId);
          }}
          announce={setAnnouncement}
          showToast={showToast}
          onClose={closeSheet}
        />
      )}
      <Toast toast={toast} onClose={closeToast} />
    </Box>
  );
}
