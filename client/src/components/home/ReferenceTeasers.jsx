import React, { useEffect, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import ArticleOutlinedIcon from "@mui/icons-material/ArticleOutlined";
import CloudOutlinedIcon from "@mui/icons-material/CloudOutlined";
import NeedsSignalAlert from "../offline/NeedsSignalAlert";
import useConnectivity from "../../hooks/useConnectivity";
import { getNews } from "../../services/serverCalls";
import { panelSx, sectionTitleSx } from "../../styles/appHomeStyle";

const cardSx = {
  ...panelSx,
  p: 2,
  display: "grid",
  gap: 0.75,
  color: "text.primary",
  textDecoration: "none",
  minHeight: 44,
  "&:hover": { bgcolor: "action.hover" },
};

const dateText = (value) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
};

// The news teaser never fails the page: no post, or an error, shows a plain link.
function useLatestPost() {
  const [post, setPost] = useState(null);
  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => getNews())
      .then((posts) => {
        if (!cancelled && Array.isArray(posts) && posts.length > 0 && posts[0]?.title) setPost(posts[0]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return post;
}

// While there is no signal the card becomes the inline "Needs signal" note, and the
// rest of Home keeps working. It is back by itself when signal returns.
function NewsCard({ post }) {
  return (
    <Box component={RouterLink} to="/app/news" sx={cardSx}>
      <Box sx={{ display: "flex", gap: 1, alignItems: "center", fontWeight: 700 }}>
        <ArticleOutlinedIcon fontSize="small" aria-hidden /> News
      </Box>
      <Typography>{post ? post.title : "Breeding news"}</Typography>
      <Typography variant="body2" color="text.secondary">
        {post ? [dateText(post.createdAt), "Open News"].filter(Boolean).join(" · ") : "Open News"}
      </Typography>
    </Box>
  );
}

function ClimateCard() {
  return (
    <Box component={RouterLink} to="/app/climate" sx={cardSx}>
      <Box sx={{ display: "flex", gap: 1, alignItems: "center", fontWeight: 700 }}>
        <CloudOutlinedIcon fontSize="small" aria-hidden /> Climate
      </Box>
      <Typography>Check frost and weather for your site</Typography>
      <Typography variant="body2" color="text.secondary">
        Open Climate
      </Typography>
    </Box>
  );
}

export default function ReferenceTeasers({ columns = 1 }) {
  const post = useLatestPost();
  const offline = useConnectivity().status === "offline";
  return (
    <section aria-labelledby="home-reference">
      <Typography id="home-reference" variant="h2" sx={sectionTitleSx}>
        Reference
      </Typography>
      <Box sx={{ mt: 1.25, display: "grid", gap: 1.5, gridTemplateColumns: columns === 2 ? { xs: "1fr", sm: "1fr 1fr" } : "1fr" }}>
        {offline ? <NeedsSignalAlert what="News" /> : <NewsCard post={post} />}
        {offline ? <NeedsSignalAlert what="Climate data" /> : <ClimateCard />}
      </Box>
    </section>
  );
}
