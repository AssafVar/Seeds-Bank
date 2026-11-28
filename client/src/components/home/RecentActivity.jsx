import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import AgricultureOutlinedIcon from "@mui/icons-material/AgricultureOutlined";
import GrassIcon from "@mui/icons-material/Grass";
import GroupsOutlinedIcon from "@mui/icons-material/GroupsOutlined";
import { activityRow, relativeTime } from "../../libs/homeFormat";
import { iconDotSx, panelSx, sectionHeadSx, sectionTitleSx } from "../../styles/appHomeStyle";

const ICONS = { plant: GrassIcon, population: GroupsOutlinedIcon, fieldLog: AgricultureOutlinedIcon };

export default function RecentActivity({ activity = [], now = new Date() }) {
  return (
    <section aria-labelledby="home-activity">
      <Box sx={sectionHeadSx}>
        <Typography id="home-activity" variant="h2" sx={sectionTitleSx}>
          Recent activity
        </Typography>
      </Box>
      {activity.length === 0 ? (
        <Box sx={{ ...panelSx, p: 2 }}>
          <Typography color="text.secondary">No activity yet. Add your first plant to see it here.</Typography>
        </Box>
      ) : (
        <Box component="ul" sx={{ ...panelSx, listStyle: "none", m: 0, px: 2, py: 0.5 }}>
          {activity.map((a, i) => {
            const row = activityRow(a);
            const Icon = ICONS[a.type] ?? GrassIcon;
            return (
              <Box
                component="li"
                key={`${a.type}-${a.at}-${i}`}
                sx={{ borderBottom: 1, borderColor: "divider", "&:last-child": { borderBottom: 0 } }}
              >
                <Box
                  component={RouterLink}
                  to={row.to}
                  sx={{
                    display: "grid",
                    gridTemplateColumns: "auto minmax(0,1fr) auto",
                    gap: 1.25,
                    alignItems: "center",
                    py: 1.25,
                    minHeight: 44,
                    color: "text.primary",
                    textDecoration: "none",
                  }}
                >
                  <Box sx={iconDotSx}>
                    <Icon fontSize="small" aria-hidden />
                  </Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }}>{row.title}</Typography>
                    <Typography variant="body2" color="text.secondary" noWrap>
                      {row.detail}
                    </Typography>
                  </Box>
                  <Typography variant="body2" color="text.secondary">
                    {relativeTime(a.at, now)}
                  </Typography>
                </Box>
              </Box>
            );
          })}
        </Box>
      )}
    </section>
  );
}
