"use client";

import * as React from "react";
import type { Status } from "@/components/settings/settings-ui";
import { FormStatus } from "@/components/ui/form";

/** A settings-ui `Status` (ok / error) shown as the form kit's status box; idle and busy render nothing. */
export function ResultStatus({ status }: { readonly status: Status }) {
  if (status.kind !== "ok" && status.kind !== "error") return null;
  return <FormStatus tone={status.kind}>{status.text}</FormStatus>;
}
