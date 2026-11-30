import React, { useCallback, useEffect, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import NewspaperOutlinedIcon from "@mui/icons-material/NewspaperOutlined";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import PageHeadline from "../../components/headline/PageHeadline";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import { getNews } from "../../services/serverCalls";
import { cardBodySx } from "../../styles/publicStyle";

function formatDate(dateString) {
  return new Date(dateString).toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

// News is public at /news and also inside the app shell at /app/news. The
// server returns every post with its full body, so there is no paging and no
// separate post page.
function NewsPage() {
  // null = loading, "error" = the request failed (getNews returns nothing then), or the posts.
  const [posts, setPosts] = useState(null);
  useDocumentTitle("News · Seeds Bank");

  const load = useCallback(() => {
    setPosts(null);
    let cancelled = false;
    getNews().then((data) => {
      if (!cancelled) setPosts(Array.isArray(data) ? data : "error");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => load(), [load]);

  let content;
  if (posts === null) {
    content = (
      <Box aria-busy="true" aria-label="Loading news" sx={{ display: "grid", gap: 1.5 }}>
        {[1, 2, 3].map((n) => (
          <Box key={n} sx={cardBodySx}>
            <Skeleton variant="text" width="50%" />
            <Skeleton variant="text" />
            <Skeleton variant="text" width="80%" />
          </Box>
        ))}
      </Box>
    );
  } else if (posts === "error") {
    content = (
      <Box role="alert" sx={{ ...cardBodySx, justifyItems: "start" }}>
        <WarningAmberIcon color="warning" />
        <Typography variant="h2" sx={{ fontSize: "1.05rem" }}>News did not load</Typography>
        <Typography color="text.secondary">Check your connection and try again.</Typography>
        <Button variant="outlined" color="inherit" onClick={load} sx={{ minHeight: 44, borderColor: "divider" }}>
          Try again
        </Button>
      </Box>
    );
  } else if (posts.length === 0) {
    content = (
      <Box sx={{ ...cardBodySx, justifyItems: "start" }}>
        <NewspaperOutlinedIcon color="primary" />
        <Typography variant="h2" sx={{ fontSize: "1.05rem" }}>No news yet</Typography>
        <Typography color="text.secondary">Posts from the Seeds Bank team will appear here.</Typography>
      </Box>
    );
  } else {
    content = (
      <Box sx={{ display: "grid", gap: 1.5 }}>
        {posts.map((post) => (
          <Box component="article" key={post.id} sx={cardBodySx}>
            <Typography component="time" dateTime={post.createdAt} color="text.secondary" sx={{ fontSize: "0.82rem" }}>
              {formatDate(post.createdAt)}
            </Typography>
            <Typography variant="h2" sx={{ fontSize: "1.15rem", overflowWrap: "anywhere" }}>{post.title}</Typography>
            <Typography color="text.secondary" sx={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{post.body}</Typography>
          </Box>
        ))}
      </Box>
    );
  }

  return (
    <Box sx={{ maxWidth: 760, mx: "auto", py: { xs: 2, sm: 3 } }}>
      <PageHeadline eyebrow="News" title="What is new" />
      {content}
    </Box>
  );
}

export default NewsPage;
