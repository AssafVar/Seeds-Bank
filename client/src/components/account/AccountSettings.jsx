import { Box, FormControl, FormControlLabel, Radio, RadioGroup, Typography } from "@mui/material";
import { classes } from "../../styles/accountStyle.js";
import useColorMode from "../../hooks/useColorMode";

function AccountSettings() {
  const { mode, setMode } = useColorMode();

  return (
    <Box style={classes.formBox}>
      <Typography style={classes.boxHeadline}>Appearance</Typography>
      <Typography style={classes.formText}>Choose a light or dark colour mode for the app</Typography>
      <FormControl sx={{ px: "10px", pb: "10px" }}>
        <RadioGroup
          aria-label="Colour mode"
          value={mode}
          onChange={(e) => setMode(e.target.value)}
        >
          <FormControlLabel value="light" control={<Radio />} label="Light" sx={{ minHeight: 44 }} />
          <FormControlLabel value="dark" control={<Radio />} label="Dark" sx={{ minHeight: 44 }} />
        </RadioGroup>
      </FormControl>
    </Box>
  );
}

export default AccountSettings;
