import { useEffect, useState } from "react";
import Box from "@mui/material/Box";
import TextField from "@mui/material/TextField";
import { classes } from "../../../styles/adminStyle.js";
import CrudTable from "../../../components/admin/CrudTable.jsx";
import EditPanel from "../../../components/admin/EditPanel.jsx";
import SectionHeader from "../../../components/admin/SectionHeader.jsx";
import Spinner from "../../../components/common/Spinner.jsx";
import useEditPanel from "../../../hooks/useEditPanel";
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
      setTimeout(() => setMessage(""), 2000);
      return;
    }

    const payload = { name: form.name, role: form.role || null, hourlyRate };

    setIsSaving(true);
    if (editingId !== null) {
      const success = await updateWorker(editingId, payload);
      setMessage(success ? "Saved" : "Failed to save");
      if (success) {
        await load();
        close();
      }
    } else {
      const created = await createWorker(payload);
      setMessage(created ? "Added" : "Failed to add");
      if (created) {
        setWorkers([...workers, created].sort((a, b) => a.name.localeCompare(b.name)));
        close();
      }
    }
    setIsSaving(false);
    setTimeout(() => setMessage(""), 2000);
  };

  const handleDelete = async (id) => {
    setDeletingId(id);
    try {
      const success = await deleteWorker(id);
      if (success) {
        setWorkers(workers.filter((w) => w.id !== id));
        if (editingId === id) close();
      }
    } catch (err) {
      // Deleting a worker who already has logged hours is a real, expected
      // outcome here (unlike varieties, where a blocked delete would be
      // unusual) - surface the server's message instead of failing silently.
      setMessage(extractErrorMessage(err));
      setTimeout(() => setMessage(""), 3000);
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
        />
        <EditPanel
          open={isOpen}
          onClose={close}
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
    </Box>
  );
}

export default WorkersSection;
