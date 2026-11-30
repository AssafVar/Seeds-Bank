import React, { useEffect } from "react";
import { Link as RouterLink, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Skeleton from "@mui/material/Skeleton";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import FieldDataTab from "../../components/fields/FieldDataTab.jsx";
import FieldHeader from "../../components/fields/FieldHeader.jsx";
import FieldJournalTab from "../../components/fields/FieldJournalTab.jsx";
import FieldMapTab from "../../components/fields/FieldMapTab.jsx";
import Toast, { useToast } from "../../components/common/Toast.jsx";
import useAuth from "../../hooks/useAuth";
import useFieldDetail from "../../hooks/useFieldDetail";
import { hasMap } from "../../libs/fieldFormat.js";

const TAB_IDS = ["journal", "map", "data"];

// Unknown or missing ?tab= falls back to the journal.
export const parseTab = (value) => (TAB_IDS.includes(value) ? value : "journal");

function PageSkeleton() {
  return (
    <Box role="status" aria-label="Loading field" sx={{ display: "grid", gap: 1.5 }}>
      <Skeleton variant="text" width={90} />
      <Skeleton variant="text" width="40%" height={44} />
      <Skeleton variant="text" width="25%" />
      <Skeleton variant="rounded" height={44} />
      <Skeleton variant="rounded" height={260} />
    </Box>
  );
}

function PageError({ loadError, projectId, onRetry }) {
  const noAccess = loadError?.kind === "no-access";
  return (
    <Alert
      severity="error"
      sx={{ mt: 1 }}
      action={
        noAccess ? (
          <Button color="inherit" component={RouterLink} to={`/app/projects/${encodeURIComponent(projectId)}/fields`} sx={{ minHeight: 44 }}>
            Back to fields
          </Button>
        ) : (
          <Button color="inherit" onClick={onRetry} sx={{ minHeight: 44 }}>
            Retry
          </Button>
        )
      }
    >
      {noAccess ? "You do not have access to this field." : "Could not load this field. Check your connection and try again."}
    </Alert>
  );
}

// The field notebook: /app/projects/:projectId/fields/:fieldId. It sits outside
// ProjectLayout and has its own header. State in the URL: ?tab=journal|map|data
// and ?sub=<sub-field id>. A sub-field id in the path redirects to its parent.
function FieldPage() {
  const { projectId, fieldId } = useParams();
  const { activeUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast, showToast, closeToast } = useToast();

  // A page that sent the user here can leave a one-off notice ("Field created")
  // in router state. Show it once, then drop it so back or a reload doesn't repeat it.
  const notice = typeof location.state?.notice === "string" ? location.state.notice : null;
  useEffect(() => {
    if (!notice) return;
    showToast(notice);
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
  }, [notice, showToast, navigate, location.pathname, location.search]);
  const userId = activeUser?.userId;
  const state = useFieldDetail({ userId, projectId, fieldId });
  const tab = parseTab(searchParams.get("tab"));
  const detail = state.detail;
  const subFields = detail?.subFields ?? [];
  const subParam = searchParams.get("sub");
  const selectedSubId = subFields.some((f) => String(f.id) === subParam) ? Number(subParam) : null;

  useEffect(() => {
    if (!detail?.field?.name) return undefined;
    const previous = document.title;
    document.title = `${detail.field.name} · Seeds Bank`;
    return () => {
      document.title = previous;
    };
  }, [detail?.field?.name]);

  if (state.status === "loading") return <PageSkeleton />;
  if (state.status === "error") return <PageError loadError={state.loadError} projectId={projectId} onRetry={state.retry} />;

  const { field } = detail;
  if (field.parentFieldId != null) {
    const next = new URLSearchParams({ sub: String(field.id) });
    if (searchParams.get("tab")) next.set("tab", parseTab(searchParams.get("tab")));
    return <Navigate replace to={`/app/projects/${encodeURIComponent(projectId)}/fields/${encodeURIComponent(field.parentFieldId)}?${next}`} />;
  }

  const setParams = (changes) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        Object.entries(changes).forEach(([k, v]) => (v === null ? next.delete(k) : next.set(k, String(v))));
        return next;
      },
      { replace: true }
    );
  const tabProps = {
    userId,
    projectId,
    field,
    subFields,
    selectedSubId,
    onSelectSub: (id) => setParams({ sub: id }),
    onOpenTab: (t) => setParams({ tab: t }),
    replaceField: state.replaceField,
    addSubField: state.addSubField,
    removeSubField: state.removeSubField,
  };
  const Content = { journal: FieldJournalTab, map: FieldMapTab, data: FieldDataTab }[tab];

  return (
    <Box>
      <FieldHeader
        userId={userId}
        projectId={projectId}
        projectName={detail.projectName}
        field={field}
        subFields={subFields}
        onRenamed={state.replaceField}
        onDeleted={() => navigate(`/app/projects/${encodeURIComponent(projectId)}/fields`, { replace: true })}
      />
      <Box sx={{ position: "sticky", top: 0, zIndex: (t) => t.zIndex.appBar - 1, bgcolor: "background.default", borderBottom: 1, borderColor: "divider", mb: 2 }}>
        <Tabs value={tab} onChange={(e, value) => setParams({ tab: value === "journal" ? null : value })} aria-label="Field sections" variant="scrollable" scrollButtons={false}>
          <Tab value="journal" label="Journal" id="field-tab-journal" aria-controls="field-panel" sx={{ minHeight: 44, textTransform: "none" }} />
          <Tab value="map" label={hasMap(field) ? "Map" : "Layout"} id="field-tab-map" aria-controls="field-panel" sx={{ minHeight: 44, textTransform: "none" }} />
          <Tab value="data" label="Season & data" id="field-tab-data" aria-controls="field-panel" sx={{ minHeight: 44, textTransform: "none" }} />
        </Tabs>
      </Box>
      <Box role="tabpanel" id="field-panel" aria-labelledby={`field-tab-${tab}`}>
        <Content {...tabProps} />
      </Box>
      <Toast toast={toast} onClose={closeToast} />
    </Box>
  );
}

export default FieldPage;
