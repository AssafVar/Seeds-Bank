import React from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { eyebrowSx, pageTitleSx } from '../../styles/publicStyle';

// The page's one h1, with an optional small label above it and an intro below.
function PageHeadline({ title, eyebrow, subtitle }) {
    return (
      <Box sx={{ mt: { xs: 1, sm: 2 }, mb: { xs: 3, sm: 4 }, display: "grid", gap: 0.5 }}>
        {eyebrow && <Typography component="span" sx={eyebrowSx}>{eyebrow}</Typography>}
        <Typography variant="h1" color="text.primary" sx={pageTitleSx}>
          {title}
        </Typography>
        {subtitle && (
          <Typography color="text.secondary" sx={{ maxWidth: "60ch", mt: 0.5 }}>
            {subtitle}
          </Typography>
        )}
      </Box>
    );
}

export default PageHeadline;
