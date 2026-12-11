import React, { useEffect, useMemo, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import Skeleton from "@mui/material/Skeleton";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { describeFatherLoadError, fatherUseText } from "../../libs/seeds";
import { getFatherCandidates } from "../../services/serverCalls";
import SeedSheet from "../seeds/SeedSheet.jsx";

const PAGE = 25;
const SEARCH_DELAY = 300;

// Picks the father among the Keep plants of the whole project. `populations`
// ([{ id, name }]) are the project's populations when the page has them; else the
// chips are built from the candidates seen so far. `tickedIds`: mothers already
// ticked, which cannot also be the father.
export default function FatherPickerSheet({ open, userId, projectId, father, tickedIds, populations, onClose, onChoose }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [populationId, setPopulationId] = useState(null);
  const [state, setState] = useState({ status: "loading", items: [], total: 0, page: 1, error: null });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [selected, setSelected] = useState(null);
  const [seen, setSeen] = useState(() => new Map());
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  const listRef = useRef(null);

  useEffect(() => {
    if (open) {
      setSelected(father ?? null);
      setText("");
      setQ("");
      setPopulationId(null);
    }
  }, [open, father]);

  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), SEARCH_DELAY);
    return () => clearTimeout(t);
  }, [text]);

  useEffect(() => {
    if (!open) return undefined;
    const mine = ++seq.current;
    setState((s) => ({ ...s, status: "loading", error: null }));
    setMoreError(false);
    getFatherCandidates(userId, projectId, { q: q || undefined, populationId: populationId ?? undefined, page: 1, pageSize: PAGE })
      .then((res) => {
        if (mine !== seq.current) return;
        const items = res.items ?? [];
        setState({ status: "ready", items, total: res.totalCount ?? items.length, page: 1, error: null });
        setSeen((m) => {
          const next = new Map(m);
          items.forEach((i) => i.populationId != null && next.set(i.populationId, i.populationName));
          return next;
        });
      })
      .catch((error) => {
        if (mine === seq.current) setState((s) => ({ ...s, status: "error", error }));
      });
    return () => {
      seq.current += 1;
    };
  }, [open, userId, projectId, q, populationId, tick]);

  const showMore = async () => {
    const mine = ++seq.current;
    setLoadingMore(true);
    setMoreError(false);
    try {
      const res = await getFatherCandidates(userId, projectId, { q: q || undefined, populationId: populationId ?? undefined, page: state.page + 1, pageSize: PAGE });
      if (mine !== seq.current) return;
      setState((s) => ({ ...s, items: [...s.items, ...(res.items ?? [])], total: res.totalCount ?? s.total, page: s.page + 1 }));
    } catch (err) {
      if (mine === seq.current) setMoreError(true);
    } finally {
      if (mine === seq.current) setLoadingMore(false);
    }
  };

  const chips = useMemo(() => {
    const list = populations?.length ? populations : [...seen.entries()].map(([id, name]) => ({ id, name }));
    return list;
  }, [populations, seen]);

  useEffect(() => {
    if (state.status !== "ready" || !selected) return;
    const el = listRef.current?.querySelector?.('input[type="radio"]:checked');
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" });
  }, [state.status, selected]);

  const clearFilters = () => {
    setText("");
    setQ("");
    setPopulationId(null);
  };
  const filtered = Boolean(q || populationId !== null);
  const { status, items, total } = state;

  let list;
  if (status === "loading" && items.length === 0) {
    list = (
      <Box role="status" aria-label="Loading plants" sx={{ display: "grid", gap: 1 }}>
        {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} variant="rounded" height={56} />)}
      </Box>
    );
  } else if (status === "error") {
    const e = describeFatherLoadError(state.error);
    list = (
      <Alert severity={e.kind === "rate" ? "warning" : "error"} role="alert" action={<Button color="inherit" size="small" onClick={() => setTick((n) => n + 1)} sx={{ minHeight: 44 }}>Try again</Button>}>
        {e.message}
      </Alert>
    );
  } else if (items.length === 0) {
    list = filtered ? (
      <Box sx={{ display: "grid", gap: 1, justifyItems: "start" }}>
        <Typography color="text.secondary">No kept plant matches. Clear the search or pick another population.</Typography>
        <Button variant="outlined" onClick={clearFilters} sx={{ minHeight: 44 }}>Clear search</Button>
      </Box>
    ) : (
      <Typography color="text.secondary">No kept plants in this project yet. Mark plants Keep on the Select page first.</Typography>
    );
  } else {
    list = (
      <Box ref={listRef} sx={{ display: "grid", gap: 1 }} aria-busy={status === "loading"}>
        <RadioGroup aria-label="Father" value={selected?.plantId ?? ""} onChange={(e) => setSelected(items.find((i) => i.plantId === e.target.value) ?? selected)} sx={{ display: "grid", gap: 0.5 }}>
          {items.map((item) => {
            const blocked = tickedIds.has(item.plantId);
            return (
              <Box
                key={item.plantId}
                component="label"
                sx={{ display: "flex", alignItems: "center", gap: 1, minHeight: 56, px: 0.5, borderRadius: 2, border: 1, borderColor: selected?.plantId === item.plantId ? "primary.main" : "divider", cursor: blocked ? "default" : "pointer", opacity: blocked ? 0.6 : 1 }}
              >
                <Radio value={item.plantId} disabled={blocked} inputProps={{ "aria-label": item.tag }} sx={{ width: 44, height: 44, flex: "none" }} />
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography sx={{ fontWeight: 700, fontFamily: "monospace", overflowWrap: "anywhere" }}>{item.tag}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ display: "block", overflowWrap: "anywhere" }}>
                    {[item.populationName, item.lineName, item.label].filter(Boolean).join(" · ")}
                  </Typography>
                  {blocked && <Typography variant="caption" color="text.secondary">Ticked as mother</Typography>}
                  {item.note && <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }} title={item.note}>{item.note}</Typography>}
                </Box>
                {item.crossedAsFatherCount > 0 && <Typography variant="caption" color="text.secondary" sx={{ flex: "none", maxWidth: 110, textAlign: "right", pr: 1 }}>{fatherUseText(item.crossedAsFatherCount)}</Typography>}
              </Box>
            );
          })}
        </RadioGroup>
        {items.length < total && (
          <Box sx={{ display: "grid", gap: 1, justifyItems: "center" }}>
            <Button variant="outlined" fullWidth disabled={loadingMore} onClick={showMore} sx={{ minHeight: 44 }}>Show more</Button>
            <Typography variant="caption" color="text.secondary">{`Showing ${items.length} of ${total}`}</Typography>
            {moreError && <Alert severity="error" role="alert" sx={{ width: "100%" }}>Could not load the plants. Try again.</Alert>}
          </Box>
        )}
      </Box>
    );
  }

  return (
    <SeedSheet
      open={open}
      titleId="father-picker-title"
      title="Choose the father"
      onClose={onClose}
      onSubmit={(e) => e.preventDefault()}
      actions={
        <>
          <Button onClick={onClose} sx={{ minHeight: 44 }}>Cancel</Button>
          <Button variant="contained" disabled={!selected} onClick={() => onChoose(selected)} sx={{ minHeight: 44 }}>
            {selected ? `Use ${selected.tag}` : "Use father"}
          </Button>
        </>
      }
    >
      <TextField
        id="father-search"
        type="search"
        label="Find a father"
        value={text}
        onChange={(e) => setText(e.target.value)}
        inputProps={{ inputMode: "search", maxLength: 100 }}
        InputLabelProps={{ shrink: true }}
        fullWidth
        sx={{ "& .MuiInputBase-root": { minHeight: 44 } }}
      />
      {chips.length > 0 && (
        <Box role="group" aria-label="Population" sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
          {[{ id: null, name: "All populations" }, ...chips].map((c) => {
            const on = populationId === c.id;
            return (
              <Chip
                key={c.id ?? "all"}
                component="button"
                type="button"
                clickable
                label={c.name}
                color={on ? "primary" : "default"}
                variant={on ? "filled" : "outlined"}
                aria-pressed={on}
                onClick={() => setPopulationId(c.id)}
                sx={{ height: 36, maxWidth: "100%", position: "relative", "&::after": { content: '""', position: "absolute", left: 0, right: 0, top: -4, bottom: -4 } }}
              />
            );
          })}
        </Box>
      )}
      {list}
    </SeedSheet>
  );
}
