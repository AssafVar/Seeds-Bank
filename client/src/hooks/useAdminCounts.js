import { useCallback, useEffect, useRef, useState } from "react";
import { ADMIN_SECTIONS } from "../pages/admin/adminSections";

const counted = ADMIN_SECTIONS.filter((section) => section.count);
const initial = () => Object.fromEntries(counted.map((s) => [s.id, { status: "loading", count: null }]));

// Item counts for the admin overview cards, loaded in parallel. Each card has
// its own status ("loading" | "ready" | "error") so one failing list does not
// hide the others; retry(id) reloads a single card.
export default function useAdminCounts() {
  const [counts, setCounts] = useState(initial);
  const mounted = useRef(true);

  const load = useCallback(async (section) => {
    setCounts((prev) => ({ ...prev, [section.id]: { status: "loading", count: null } }));
    let count;
    try {
      count = await section.count();
    } catch (e) {
      count = undefined;
    }
    if (!mounted.current) return;
    setCounts((prev) => ({
      ...prev,
      [section.id]: typeof count === "number" ? { status: "ready", count } : { status: "error", count: null },
    }));
  }, []);

  useEffect(() => {
    mounted.current = true;
    counted.forEach(load);
    return () => {
      mounted.current = false;
    };
  }, [load]);

  const retry = useCallback((id) => load(counted.find((s) => s.id === id)), [load]);

  return { counts, retry };
}
