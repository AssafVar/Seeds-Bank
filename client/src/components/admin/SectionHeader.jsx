import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";

// Title (+ optional description) on the left, an "Add" button on the right -
// the header row repeated at the top of every Admin CRUD section.
function SectionHeader({ title, description, buttonLabel, onAdd }) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 2, mb: 2 }}>
      <Box sx={{ minWidth: 0 }}>
        {/* The section title is the page's one h1; the breadcrumb above names it too. */}
        <Typography variant="h1" component="h1" sx={{ fontSize: { xs: 26, md: 32 }, fontWeight: 700 }}>
          {title}
        </Typography>
        {description && (
          <Typography variant="body2" color="text.secondary">
            {description}
          </Typography>
        )}
      </Box>
      <Button variant="contained" startIcon={<AddIcon />} onClick={onAdd} sx={{ flexShrink: 0, minHeight: 44 }}>
        {buttonLabel}
      </Button>
    </Box>
  );
}

export default SectionHeader;
