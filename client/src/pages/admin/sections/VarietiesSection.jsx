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
  createVegetableVariety,
  deleteVegetableVariety,
  getVegetableVarieties,
  updateVegetableVariety,
} from "../../../services/serverCalls";

const emptyForm = {
  name: "",
  plantSpacing: "",
  rowSpacing: "",
  waterMmPerSeason: "",
  fertilizerKgPer100m2: "",
  seedBufferPercent: "",
  seedUnit: "seeds",
};

const columns = [
  { key: "name", header: "Name" },
  { key: "plantSpacing", header: "Plant spacing", align: "right", render: (v) => `${v.plantSpacing}m` },
  { key: "rowSpacing", header: "Row spacing", align: "right", render: (v) => `${v.rowSpacing}m` },
  { key: "water", header: "Water", align: "right", render: (v) => `${v.waterMmPerSeason}mm` },
  { key: "fertilizer", header: "Fertilizer", align: "right", render: (v) => `${v.fertilizerKgPer100m2}kg/100m²` },
  {
    key: "seedBuffer",
    header: "Seed buffer",
    align: "right",
    render: (v) => `${Math.round(v.seedBufferPercent * 100)}%`,
  },
  { key: "seedUnit", header: "Seed unit" },
];

function VarietiesSection() {
  const [isLoading, setIsLoading] = useState(true);
  const [varieties, setVarieties] = useState([]);
  const [message, setMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const { toast, showToast, closeToast } = useToast();

  const { isOpen, editing, form, setForm, openNew, openRow, close } = useEditPanel({
    rows: varieties,
    ready: !isLoading,
    emptyForm,
    toForm: (v) => ({
      name: v.name,
      plantSpacing: String(v.plantSpacing),
      rowSpacing: String(v.rowSpacing),
      waterMmPerSeason: String(v.waterMmPerSeason),
      fertilizerKgPer100m2: String(v.fertilizerKgPer100m2),
      seedBufferPercent: String(Math.round(v.seedBufferPercent * 100)),
      seedUnit: v.seedUnit || "seeds",
    }),
  });
  const editingId = editing?.id ?? null;

  const load = async () => {
    const data = await getVegetableVarieties();
    if (data) setVarieties(data);
  };

  useEffect(() => {
    getVegetableVarieties().then((data) => {
      if (data) setVarieties(data);
      setIsLoading(false);
    });
  }, []);

  const handleSave = async () => {
    const numericValues = [
      form.plantSpacing,
      form.rowSpacing,
      form.waterMmPerSeason,
      form.fertilizerKgPer100m2,
      form.seedBufferPercent,
    ].map(Number);
    if (!form.name || numericValues.some((v) => !(v >= 0))) {
      setMessage("Please fill in a name and non-negative numbers");
      return;
    }

    const payload = {
      name: form.name,
      plantSpacing: numericValues[0],
      rowSpacing: numericValues[1],
      waterMmPerSeason: numericValues[2],
      fertilizerKgPer100m2: numericValues[3],
      seedBufferPercent: numericValues[4] / 100,
      seedUnit: form.seedUnit || "seeds",
    };

    setIsSaving(true);
    setMessage("");
    if (editingId !== null) {
      const success = await updateVegetableVariety(editingId, payload);
      if (success) {
        await load();
        close();
        showToast("Variety saved");
      } else {
        setMessage("Couldn't save. Try again.");
      }
    } else {
      const created = await createVegetableVariety(payload);
      if (created) {
        setVarieties([...varieties, created].sort((a, b) => a.name.localeCompare(b.name)));
        close();
        showToast("Variety added");
      } else {
        setMessage("Couldn't add. Try again.");
      }
    }
    setIsSaving(false);
  };

  const handleDelete = async (id) => {
    setDeletingId(id);
    const success = await deleteVegetableVariety(id);
    setDeletingId(null);
    if (success) {
      setVarieties(varieties.filter((v) => v.id !== id));
      if (editingId === id) close();
      showToast("Variety deleted");
    } else {
      showToast("Couldn't delete the variety. Try again.", "error");
    }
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
        title="Vegetable varieties"
          description="Powers the variety dropdown and materials estimate everywhere in the app."
          buttonLabel="New variety"
          onAdd={openNew}
        />
        <CrudTable
          columns={columns}
          rows={varieties}
          getRowId={(v) => v.id}
          getRowLabel={(v) => v.name}
          selectedId={editingId}
          onEdit={openRow}
          onRowClick={openRow}
          onDelete={handleDelete}
          deletingId={deletingId}
          emptyText="No varieties yet."
          deleteNoun="variety"
        />
        <EditPanel
          open={isOpen}
          onClose={() => {
            setMessage("");
            close();
          }}
          title={editingId !== null ? "Edit variety" : "New variety"}
          onDelete={editingId !== null ? () => handleDelete(editingId) : undefined}
          deleteNoun="variety"
          message={message}
          onSave={handleSave}
          saveLabel={editingId !== null ? "Save" : "Add"}
          saving={isSaving}
          saveDisabled={!form.name || isSaving}
        >
          <TextField label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Box sx={{ display: "flex", gap: 2 }}>
            <TextField
              label="Plant spacing (m)"
              type="number"
              fullWidth
              value={form.plantSpacing}
              onChange={(e) => setForm({ ...form, plantSpacing: e.target.value })}
            />
            <TextField
              label="Row spacing (m)"
              type="number"
              fullWidth
              value={form.rowSpacing}
              onChange={(e) => setForm({ ...form, rowSpacing: e.target.value })}
            />
          </Box>
          <Box sx={{ display: "flex", gap: 2 }}>
            <TextField
              label="Water (mm/season)"
              type="number"
              fullWidth
              value={form.waterMmPerSeason}
              onChange={(e) => setForm({ ...form, waterMmPerSeason: e.target.value })}
            />
            <TextField
              label="Fertilizer (kg/100m²)"
              type="number"
              fullWidth
              value={form.fertilizerKgPer100m2}
              onChange={(e) => setForm({ ...form, fertilizerKgPer100m2: e.target.value })}
            />
          </Box>
          <Box sx={{ display: "flex", gap: 2 }}>
            <TextField
              label="Seed buffer (%)"
              type="number"
              fullWidth
              value={form.seedBufferPercent}
              onChange={(e) => setForm({ ...form, seedBufferPercent: e.target.value })}
            />
            <TextField
              label="Seed unit"
              fullWidth
              value={form.seedUnit}
              onChange={(e) => setForm({ ...form, seedUnit: e.target.value })}
            />
          </Box>
        </EditPanel>
        <Toast toast={toast} onClose={closeToast} />
    </Box>
  );
}

export default VarietiesSection;
