import { useEffect, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { classes } from "../../../styles/adminStyle.js";
import Spinner, { InlineSpinner } from "../../../components/common/Spinner.jsx";
import Toast, { useToast } from "../../../components/common/Toast.jsx";
import { getSiteContent, updateSiteContent } from "../../../services/serverCalls";

const emptyContent = {
  description: "",
  contactEmail: "",
  contactPhone: "",
  contactAddress: "",
  videoUrl: "",
};

function HomeContentSection() {
  const [isLoading, setIsLoading] = useState(true);
  const [content, setContent] = useState(emptyContent);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const { toast, showToast, closeToast } = useToast();

  useEffect(() => {
    getSiteContent().then((data) => {
      if (data) {
        setContent({
          description: data.description || "",
          contactEmail: data.contactEmail || "",
          contactPhone: data.contactPhone || "",
          contactAddress: data.contactAddress || "",
          videoUrl: data.videoUrl || "",
        });
      }
      setIsLoading(false);
    });
  }, []);

  const handleFieldChange = (field) => (e) => {
    setContent({ ...content, [field]: e.target.value });
  };

  const handleSave = async () => {
    setIsSaving(true);
    setSaveError("");
    const success = await updateSiteContent(content);
    setIsSaving(false);
    if (success) showToast("Home page content saved");
    else setSaveError("Couldn't save. Check the video link and try again.");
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
      <Typography variant="h1" component="h1" gutterBottom sx={{ fontSize: { xs: 26, md: 32 }, fontWeight: 700 }}>
          Home page content
        </Typography>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <TextField
            label="Description"
            multiline
            minRows={3}
            value={content.description}
            onChange={handleFieldChange("description")}
          />
          <TextField label="Contact email" value={content.contactEmail} onChange={handleFieldChange("contactEmail")} />
          <TextField label="Contact phone" value={content.contactPhone} onChange={handleFieldChange("contactPhone")} />
          <TextField
            label="Contact address"
            value={content.contactAddress}
            onChange={handleFieldChange("contactAddress")}
          />
          <TextField
            label="Video URL"
            helperText="An https link to a YouTube or Vimeo video"
            value={content.videoUrl}
            onChange={handleFieldChange("videoUrl")}
          />
          <Box sx={{ display: "flex", alignItems: "center", gap: 2 }}>
            <Button variant="contained" onClick={handleSave} disabled={isSaving} sx={{ minHeight: 44 }}>
              {isSaving ? <InlineSpinner size={20} /> : "Save"}
            </Button>
            {saveError && (
              <Typography variant="body2" color="error" role="alert">
                {saveError}
              </Typography>
            )}
          </Box>
        </Box>
        <Toast toast={toast} onClose={closeToast} />
    </Box>
  );
}

export default HomeContentSection;
