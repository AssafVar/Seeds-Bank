import React from "react";
import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import MailOutlineIcon from "@mui/icons-material/MailOutline";
import PhoneOutlinedIcon from "@mui/icons-material/PhoneOutlined";
import PlaceOutlinedIcon from "@mui/icons-material/PlaceOutlined";
import { cardBodySx } from "../../styles/publicStyle";

function Row({ icon: Icon, label, children }) {
  return (
    <Box sx={{ display: "flex", gap: 1, alignItems: "flex-start", overflowWrap: "anywhere" }}>
      <Icon fontSize="small" color="primary" titleAccess={label} sx={{ mt: "2px" }} />
      <Typography>{children}</Typography>
    </Box>
  );
}

// The admin-edited contact slot: email, phone, address. Shows only what is stored.
function ContactSection({ contactEmail, contactPhone, contactAddress }) {
  const hasContactInfo = contactEmail || contactPhone || contactAddress;

  return (
    <Box sx={cardBodySx}>
      <Typography variant="h2" sx={{ fontSize: "1rem", fontWeight: 650 }}>Contact</Typography>
      {hasContactInfo ? (
        <Stack spacing={0.75}>
          {contactEmail && <Row icon={MailOutlineIcon} label="Email">{contactEmail}</Row>}
          {contactPhone && <Row icon={PhoneOutlinedIcon} label="Phone">{contactPhone}</Row>}
          {contactAddress && <Row icon={PlaceOutlinedIcon} label="Address">{contactAddress}</Row>}
        </Stack>
      ) : (
        <Typography color="text.secondary">Contact details are coming soon.</Typography>
      )}
    </Box>
  );
}

export default ContactSection;
