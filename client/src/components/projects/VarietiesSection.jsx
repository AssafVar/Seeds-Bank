import React, { useEffect, useState } from "react";
import Box from "@mui/material/Box";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Grid from "@mui/material/Grid";
import Typography from "@mui/material/Typography";
import { getFields } from "../../services/serverCalls";
import Spinner from "../common/Spinner.jsx";

function groupByVariety(fields) {
  const groups = {};
  for (const field of fields) {
    if (!field.variety) continue;
    if (!groups[field.variety]) {
      groups[field.variety] = { variety: field.variety, fieldCount: 0, totalCapacity: 0, fieldNames: [] };
    }
    groups[field.variety].fieldCount += 1;
    groups[field.variety].totalCapacity += field.totalCapacity;
    groups[field.variety].fieldNames.push(field.name);
  }
  return Object.values(groups).sort((a, b) => b.totalCapacity - a.totalCapacity);
}

// The server caps a page at 50 fields, so read every page (bounded, in case of a bad total).
const PAGE_SIZE = 50;
const MAX_PAGES = 40;

export async function getAllFields(userId, projectId) {
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await getFields(userId, projectId, page, PAGE_SIZE);
    if (!data || !Array.isArray(data.items)) return null;
    all.push(...data.items);
    if (page >= (data.totalPages || 0) || data.items.length === 0) break;
  }
  return all;
}

function VarietiesSection({ userId, projectId }) {
  const [fields, setFields] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFields(null);
    setFailed(false);
    getAllFields(userId, projectId)
      .then((all) => {
        if (cancelled) return;
        if (all === null) setFailed(true);
        else setFields(all);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [userId, projectId]);

  if (failed) {
    return (
      <Typography role="alert" variant="body2" color="error" sx={{ mt: 4 }}>
        Couldn't load this project's fields. Please try again.
      </Typography>
    );
  }

  if (fields === null) {
    return <Spinner />;
  }

  const varieties = groupByVariety(fields);

  if (fields.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ mt: 4 }}>
        No fields yet. Add a field (with a vegetable variety selected) to see it here.
      </Typography>
    );
  }

  if (varieties.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ mt: 4 }}>
        None of this project's fields have a vegetable variety set yet — pick one when adding or
        editing a field to see it grouped here.
      </Typography>
    );
  }

  return (
    <Box sx={{ mt: 4 }}>
      <Typography variant="h5" sx={{ mb: 2 }}>
        Varieties
      </Typography>
      <Grid container spacing={2}>
        {varieties.map((v) => (
          <Grid item xs={12} sm={6} md={4} key={v.variety}>
            <Card variant="outlined">
              <CardContent>
                <Typography variant="subtitle1" fontWeight="bold" gutterBottom>
                  {v.variety}
                </Typography>
                <Typography variant="body2">
                  {v.fieldCount} field{v.fieldCount === 1 ? "" : "s"} ·{" "}
                  <strong>{v.totalCapacity} plants</strong> total
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  {v.fieldNames.join(", ")}
                </Typography>
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>
    </Box>
  );
}

export default VarietiesSection;
