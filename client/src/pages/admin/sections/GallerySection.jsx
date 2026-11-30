import { useEffect, useState } from "react";
import Box from "@mui/material/Box";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import DeleteIcon from "@mui/icons-material/Delete";
import { classes } from "../../../styles/adminStyle.js";
import ConfirmDialog from "../../../components/admin/ConfirmDialog.jsx";
import EditPanel from "../../../components/admin/EditPanel.jsx";
import SectionHeader from "../../../components/admin/SectionHeader.jsx";
import Spinner, { InlineSpinner } from "../../../components/common/Spinner.jsx";
import { useSearchParams } from "react-router-dom";
import {
  deleteGalleryImage,
  getSiteContent,
  uploadGalleryImage,
} from "../../../services/serverCalls";

function GallerySection() {
  const [isLoading, setIsLoading] = useState(true);
  const [images, setImages] = useState([]);
  const [selectedFile, setSelectedFile] = useState(null);
  const [caption, setCaption] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState("");
  // The upload panel is ?edit=new. Photos have no caption-edit endpoint, so
  // there is no ?edit=<id>; anything else is dropped.
  const [params, setParams] = useSearchParams();
  const editParam = params.get("edit");
  const panelOpen = editParam === "new";

  const setEdit = (value, replace) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === null) next.delete("edit");
        else next.set("edit", value);
        return next;
      },
      { replace }
    );
  const closePanel = () => {
    setSelectedFile(null);
    setCaption("");
    setEdit(null, true);
  };

  useEffect(() => {
    if (!isLoading && editParam !== null && editParam !== "new") {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("edit");
          return next;
        },
        { replace: true }
      );
    }
  }, [isLoading, editParam, setParams]);
  const [deletingImageId, setDeletingImageId] = useState(null);
  const [confirmImageId, setConfirmImageId] = useState(null);

  useEffect(() => {
    getSiteContent().then((data) => {
      if (data) setImages(data.images || []);
      setIsLoading(false);
    });
  }, []);

  const handleUpload = async () => {
    if (!selectedFile) return;
    setIsUploading(true);
    const uploaded = await uploadGalleryImage(selectedFile, caption);
    setIsUploading(false);
    if (uploaded) {
      setImages([uploaded, ...images]);
      setUploadMessage("Uploaded");
      closePanel();
    } else {
      setUploadMessage("Upload failed");
    }
    setTimeout(() => setUploadMessage(""), 2000);
  };

  const handleDeleteImage = async (imageId) => {
    setDeletingImageId(imageId);
    const success = await deleteGalleryImage(imageId);
    setDeletingImageId(null);
    if (success) {
      setImages(images.filter((image) => image.id !== imageId));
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
      <SectionHeader title="Picture gallery" buttonLabel="Upload photo" onAdd={() => setEdit("new", false)} />
      {uploadMessage && (
        <Typography variant="body2" role="status" sx={{ mb: 1 }}>
          {uploadMessage}
        </Typography>
      )}
        <EditPanel
          open={panelOpen}
          onClose={closePanel}
          title="Upload photo"
          onSave={handleUpload}
          saveLabel="Upload"
          saving={isUploading}
          saveDisabled={!selectedFile || isUploading}
        >
          <input
            type="file"
            aria-label="Photo file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
          />
          <TextField label="Caption (optional)" value={caption} onChange={(e) => setCaption(e.target.value)} />
        </EditPanel>
        <Grid container spacing={1}>
          {images.map((image) => (
            <Grid item xs={6} sm={4} key={image.id}>
              <Box sx={{ position: "relative" }}>
                <img
                  src={image.url}
                  alt={image.caption || "Gallery"}
                  style={{ width: "100%", borderRadius: 4 }}
                />
                <IconButton
                  aria-label={`Delete photo ${image.caption || ""}`.trim()}
                  onClick={() => setConfirmImageId(image.id)}
                  disabled={deletingImageId === image.id}
                  sx={{ position: "absolute", top: 4, right: 4, width: 44, height: 44, bgcolor: "background.paper" }}
                >
                  {deletingImageId === image.id ? (
                    <InlineSpinner size={16} />
                  ) : (
                    <DeleteIcon color="error" fontSize="small" />
                  )}
                </IconButton>
              </Box>
            </Grid>
          ))}
          {images.length === 0 && (
            <Typography variant="body2" sx={{ p: 2 }}>
              No photos uploaded yet.
            </Typography>
          )}
        </Grid>

        <ConfirmDialog
          open={confirmImageId != null}
          title="Delete this photo?"
          message="This can't be undone."
          onCancel={() => setConfirmImageId(null)}
          onConfirm={() => {
            handleDeleteImage(confirmImageId);
            setConfirmImageId(null);
          }}
        />
    </Box>
  );
}

export default GallerySection;
