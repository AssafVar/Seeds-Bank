import React from "react";
import Box from "@mui/material/Box";
import FormControlLabel from "@mui/material/FormControlLabel";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import Typography from "@mui/material/Typography";
import BrightnessAutoOutlinedIcon from "@mui/icons-material/BrightnessAutoOutlined";
import DarkModeOutlinedIcon from "@mui/icons-material/DarkModeOutlined";
import LightModeOutlinedIcon from "@mui/icons-material/LightModeOutlined";
import useColorMode from "../../hooks/useColorMode";

const OPTIONS = [
  { value: "light", label: "Light", Icon: LightModeOutlinedIcon },
  { value: "dark", label: "Dark", Icon: DarkModeOutlinedIcon },
  { value: "system", label: "System", Icon: BrightnessAutoOutlinedIcon },
];

function AccountAppearance() {
  const { preference, setMode } = useColorMode();

  return (
    <Box>
      <RadioGroup
        row
        aria-label="Colour mode"
        value={preference}
        onChange={(e) => setMode(e.target.value)}
        sx={{ display: "grid", gridTemplateColumns: { xs: "repeat(auto-fit, minmax(140px, 1fr))", sm: "repeat(3, minmax(0, 1fr))" }, gap: 1 }}
      >
        {OPTIONS.map(({ value, label, Icon }) => {
          const checked = preference === value;
          return (
            <FormControlLabel
              key={value}
              value={value}
              control={<Radio sx={{ p: 0.5 }} />}
              label={
                <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
                  <Icon fontSize="small" aria-hidden />
                  {label}
                </Box>
              }
              sx={{
                m: 0,
                minHeight: 48,
                px: 1,
                border: 1,
                borderColor: checked ? "primary.main" : "divider",
                borderRadius: 2,
                bgcolor: checked ? "action.selected" : "transparent",
                color: checked ? "primary.main" : "text.primary",
                fontWeight: checked ? 700 : 500,
              }}
            />
          );
        })}
      </RadioGroup>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        System follows your device. This choice is saved on this device only.
      </Typography>
    </Box>
  );
}

export default AccountAppearance;
