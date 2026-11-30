import { useEffect, useState } from "react";
import Box from "@mui/material/Box";
import TextField from "@mui/material/TextField";
import { classes } from "../../../styles/adminStyle.js";
import CrudTable from "../../../components/admin/CrudTable.jsx";
import EditPanel from "../../../components/admin/EditPanel.jsx";
import SectionHeader from "../../../components/admin/SectionHeader.jsx";
import Spinner from "../../../components/common/Spinner.jsx";
import useEditPanel from "../../../hooks/useEditPanel";
import Toast, { useToast } from "../../../components/common/Toast.jsx";
import {
  createWorker,
  deleteWorker,
  extractErrorMessage,
  getWorkers,
  updateWorker,
} from "../../../services/serverCalls";

const emptyForm = { name: "", role: "", hourlyRate: "" };

const columns = [
  { key: "name", header: "Name" },
  { key: "role", header: "Role", render: (w) => w.role || "—" },
  { key: "hourlyRate", header: "Hourly rate", align: "right", render: (w) => `$${w.hourlyRate}/h` },
];

function WorkersSection() {
  const [isLoading, setIsLoading] = useState(true);
  const [workers, setWorkers] = useState([]);
  const [message, setMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const { toast, showToast, closeToast } = useToast();

  const { isOpen, editing, form, setForm, openNew, openRow, close } = useEditPanel({
    rows: workers,
    ready: !isLoading,
    emptyForm,
    toForm: (w) => ({ name: w.name, role: w.role || "", hourlyRate: String(w.hourlyRate) }),
  });
  const editingId = editing?.id ?? null;

  const load = async () => {
    const data = await getWorkers();
    if (data) setWorkers(data);
  };

  useEffect(() => {
    getWorkers().then((data) => {
      if (data) setWorkers(data);
      setIsLoading(false);
    });
  }, []);

  const handleSave = async () => {
    const hourlyRate = Number(form.hourlyRate);
    if (!form.name || !(hourlyRate >= 0)) {
      setMessage("Please fill in a name and a non-negative rate");
      return;
    }

    const payload = { name: form.name, role: form.role || null, hourlyRate };

    setIsSaving(true);
    setMessage("");
    if (editingId !== null) {
      const success = await updateWorker(editingId, payload);
      if (success) {
        await load();
        close();
        showToast("Worker saved");
      } else {
        setMessage("Couldn't save. Try again.");
      }
    } else {
      const created = await createWorker(payload);
      if (created) {
        setWorkers([...workers, created].sort((a, b) => a.name.localeCompare(b.name)));
        close();
        showToast("Worker added");
      } else {
        setMessage("Couldn't add. Try again.");
      }
    }
    setIsSaving(false);
  };

  const handleDelete = async (id) => {
    setDeletingId(id);
    try {
      const success = await deleteWorker(id);
      if (success) {
        setWorkers(workers.filter((w) => w.id !== id));
        if (editingId === id) close();
        showToast("Worker deleted");
      } else {
        showToast("Couldn't delete the worker. Try again.", "error");
      }
    } catch (err) {
      // Deleting a worker who already has logged hours is a real, expected
      // outcome here. The delete may come from the table with no panel open,
      // so the server's reason goes in the toast.
      showToast(extractErrorMessage(err) || "Couldn't delete the worker. Try again.", "error");
    }
    setDeletingId(null);
  };

  if (isLoading) {
    return (
      <Box style={classes.sectionBox}>
        <Spinner />
      </Box>
    );
  }

  return (
    <Box style={classes.sectionBox}>
      <SectionHeader
        title="Workers"
          description="Shared roster used for logging hours/cost against a field's Labor tab."
          buttonLabel="New worker"
          onAdd={openNew}
        />
        <CrudTable
          columns={columns}
          rows={workers}
          getRowId={(w) => w.id}
          getRowLabel={(w) => w.name}
          selectedId={editingId}
          onEdit={openRow}
          onRowClick={openRow}
          onDelete={handleDelete}
          deletingId={deletingId}
          emptyText="No workers yet."
          deleteNoun="worker"
        />
        <EditPanel
          open={isOpen}
          onClose={() => {
            setMessage("");
            close();
          }}
          title={editingId !== null ? "Edit worker" : "New worker"}
          onDelete={editingId !== null ? () => handleDelete(editingId) : undefined}
          deleteNoun="worker"
          message={message}
          onSave={handleSave}
          saveLabel={editingId !== null ? "Save" : "Add"}
          saving={isSaving}
          saveDisabled={!form.name || isSaving}
        >
          <TextField label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Box sx={{ display: "flex", gap: 2 }}>
            <TextField
              label="Role (optional)"
              fullWidth
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
            />
            <TextField
              label="Hourly rate"
              type="number"
              fullWidth
              value={form.hourlyRate}
              onChange={(e) => setForm({ ...form, hourlyRate: e.target.value })}
            />
          </Box>
        </EditPanel>
        <Toast toast={toast} onClose={closeToast} />
    </Box>
  );
}

export default WorkersSection;
