"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Runs `load` now and then every `ms` while the page is visible. Keeps the last good data when a refresh fails, so a
 * short outage shows a notice instead of an empty page.
 */
export function usePolled<T>(load: () => Promise<T>, ms: number, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fn = useRef(load);
  useEffect(() => {
    fn.current = load;
  });

  useEffect(() => {
    let off = false;
    const run = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      try {
        const d = await fn.current();
        if (off) return;
        setData(d);
        setError(null);
      } catch (e) {
        if (!off) setError((e as Error).message);
      } finally {
        if (!off) setLoading(false);
      }
    };
    void run();
    const id = setInterval(run, ms);
    return () => {
      off = true;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, ...deps]);

  return { data, error, loading };
}
