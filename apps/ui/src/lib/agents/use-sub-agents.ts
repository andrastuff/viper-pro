"use client";

import { useEffect, useState } from "react";
import { agentsApi } from "./api";

export function useSubAgentsAvailability(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    void agentsApi.profiles().then(result => {
      if (active) setEnabled(result.ok && result.data.enabled);
    });
    return () => { active = false; };
  }, []);
  return enabled;
}
