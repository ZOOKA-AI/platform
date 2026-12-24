"use client";

import useSWR from "swr";
import { loadProfile } from "@/lib/settings/profile-action";

export function useProfile(id?: string) {
  return useSWR(
    id ? ["account-profile", id] : null,
    ([, accountId]) => loadProfile(accountId),
    { revalidateOnFocus: true }
  );
}
