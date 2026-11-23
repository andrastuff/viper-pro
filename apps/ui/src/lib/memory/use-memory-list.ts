"use client";
import { useEffect, useState } from "react";
import { browserMemory, memoryError } from "./service";
import type { MemoryPage } from "./types";
import type { MemoryLabels } from "./labels";

export function useMemoryList(query: string, labels: MemoryLabels) {
  const [page, setPage] = useState<MemoryPage | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    const service = browserMemory();
    const timer = setTimeout(() => {
      setPage(null); setError("");
      const search = query.trim();
      service.api.list(search.length >= 2 ? search : "").then(result => {
        if (active && service.current()) setPage(result);
      }, reason => { if (active && service.current()) setError(memoryError(reason, labels)); });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [query, revision, labels]);
  return { page, error, reload: () => { setPage(null); setRevision(value => value + 1); } };
}
