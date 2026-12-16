import React, { useEffect, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import useSignedInUser from "../../hooks/useSignedInUser";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import { getSiteContent } from "../../services/serverCalls";
import { cardSx, eyebrowSx, sectionSx } from "../../styles/publicStyle";
import ContactSection from "./ContactSection";
import FeatureCards from "./FeatureCards";
import GallerySection from "./GallerySection";
import LinesPreview from "./LinesPreview";
import StartSteps from "./StartSteps";
import VideoSection from "./VideoSection";

// The public landing page (direction A, "product page"), shown at / to a
// signed-out visitor and at /welcome to anyone. Everything is fixed copy except
// the admin-edited slots near the bottom, which show only what SiteContent holds.
function HomePage() {
  const activeUser = useSignedInUser();
  useDocumentTitle("Seeds Bank · Know which lines to keep");

  const [siteContent, setSiteContent] = useState(null);
  const [isLoadingSiteContent, setIsLoadingSiteContent] = useState(true);

  useEffect(() => {
    let cancelled = false;
    getSiteContent().then((data) => {
      if (cancelled) return;
      if (data) setSiteContent(data);
      setIsLoadingSiteContent(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const images = siteContent?.images || [];

  return (
    <>
      <Box
        component="section"
        sx={{
          pt: { xs: 3.5, sm: 7 },
          pb: { xs: 2.5, sm: 4.5 },
          display: "grid",
          gap: { xs: 2.75, md: 4.5 },
          gridTemplateColumns: { xs: "1fr", md: "1fr 1.05fr" },
          alignItems: "center",
        }}
      >
        <Box sx={{ display: "grid", gap: 2, justifyItems: "start" }}>
          <Typography component="span" sx={eyebrowSx}>For plant breeders</Typography>
          <Typography
            variant="h1"
            sx={{ fontSize: { xs: "2.1rem", sm: "2.9rem" }, lineHeight: 1.08, letterSpacing: "-0.025em", fontWeight: 700, maxWidth: "16ch" }}
          >
            Know which lines to keep.
          </Typography>
          <Typography color="text.secondary" sx={{ fontSize: "1.1rem", maxWidth: "44ch" }}>
            Seeds Bank tracks every plant, generation and cross in your breeding program, flags stable lines, and works in
            the field on your phone.
          </Typography>
          <Box sx={{ display: "flex", gap: 1.25, flexWrap: "wrap" }}>
            {activeUser ? (
              <>
                <Button component={RouterLink} to="/app" variant="contained" endIcon={<ArrowForwardIcon />} sx={{ minHeight: 44 }}>
                  Open the app
                </Button>
                <Button component={RouterLink} to="/news" variant="outlined" color="inherit" sx={{ minHeight: 44, borderColor: "divider" }}>
                  What is new
                </Button>
              </>
            ) : (
              <>
                <Button component={RouterLink} to="/signup" variant="contained" sx={{ minHeight: 44 }}>
                  Create an account
                </Button>
                <Button component={RouterLink} to="/about" variant="outlined" color="inherit" sx={{ minHeight: 44, borderColor: "divider" }}>
                  See what it does
                </Button>
              </>
            )}
          </Box>
        </Box>
        <LinesPreview />
      </Box>

      {activeUser && (
        <Box component="section" aria-label="Welcome back" sx={{ ...cardSx, p: 1.5, display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap" }}>
          <Avatar sx={{ width: 34, height: 34, bgcolor: "var(--color-primary-tint)", color: "primary.main", fontSize: "0.85rem", fontWeight: 700 }}>
            {(activeUser.userName || activeUser.email || "?").trim().charAt(0).toUpperCase()}
          </Avatar>
          <Typography sx={{ flex: 1, minWidth: 160, fontWeight: 700 }}>
            {activeUser.userName ? `Welcome back, ${activeUser.userName}.` : "Welcome back."}
          </Typography>
          <Button component={RouterLink} to="/app" variant="outlined" color="inherit" sx={{ minHeight: 44, borderColor: "divider" }}>
            Continue
          </Button>
        </Box>
      )}

      <FeatureCards />
      <StartSteps />

      <Box component="section" aria-label="From the team" sx={{ ...sectionSx, display: "grid", gap: 2.75 }}>
        {isLoadingSiteContent ? (
          <Box aria-busy="true" aria-label="Loading" sx={{ display: "grid", gap: 1.5 }}>
            <Skeleton variant="text" width="60%" />
            <Skeleton variant="text" width="45%" />
            <Skeleton variant="rounded" height={140} />
          </Box>
        ) : (
          <>
            {siteContent?.description && (
              <Box sx={{ maxWidth: "70ch" }}>
                <Typography component="span" sx={eyebrowSx}>From the team</Typography>
                <Typography sx={{ fontSize: "1.1rem", mt: 0.75, whiteSpace: "pre-line" }}>{siteContent.description}</Typography>
              </Box>
            )}
            <GallerySection images={images} />
            <Box
              sx={{
                display: "grid",
                gap: 1.5,
                alignItems: "start",
                gridTemplateColumns: { xs: "1fr", md: siteContent?.videoUrl ? "1fr 1fr" : "1fr" },
              }}
            >
              <VideoSection videoUrl={siteContent?.videoUrl} />
              <ContactSection
                contactEmail={siteContent?.contactEmail}
                contactPhone={siteContent?.contactPhone}
                contactAddress={siteContent?.contactAddress}
              />
            </Box>
          </>
        )}
      </Box>

      {!activeUser && (
        <Box
          component="section"
          aria-labelledby="cta-heading"
          sx={{
            bgcolor: "primary.main",
            color: "primary.contrastText",
            borderRadius: 1.5,
            p: { xs: 2.5, sm: 4 },
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 2,
            flexWrap: "wrap",
          }}
        >
          <Box>
            <Typography variant="h2" id="cta-heading" sx={{ fontSize: "1.4rem", fontWeight: 650 }}>
              Ready to organize your program?
            </Typography>
            <Typography sx={{ opacity: 0.9, mt: 0.5 }}>Create an account and start your first project.</Typography>
          </Box>
          <Button
            component={RouterLink}
            to="/signup"
            variant="contained"
            sx={{ minHeight: 44, bgcolor: "background.default", color: "text.primary", "&:hover": { bgcolor: "background.paper" }, "&:focus-visible": { outlineColor: (t) => t.palette.background.default } }}
          >
            Create account
          </Button>
        </Box>
      )}
    </>
  );
}

export default HomePage;
