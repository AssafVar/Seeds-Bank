import { useEffect } from "react";

// Sets the browser tab title while the page is mounted and restores the
// previous one on unmount, so every public page has its own real title.
export default function useDocumentTitle(title) {
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);
}
