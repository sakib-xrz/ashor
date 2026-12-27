"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { api, ApiError } from "@/lib/api";
import type { User } from "@/lib/types";

/** null means signed out; undefined means not known yet. */
export function useSession(): User | null | undefined {
  const { data } = useQuery({
    queryKey: ["me"],
    queryFn: () =>
      api.me().catch((error) => {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }),
    staleTime: 5 * 60_000,
  });
  return data;
}

/** Sends visitors who are not signed in with this role to the right place. */
export function useRequiredUser(role?: User["role"]): User | undefined {
  const user = useSession();
  const router = useRouter();
  const path = usePathname();
  const isWrongRole = Boolean(user && role && user.role !== role);
  useEffect(() => {
    if (user === null) router.replace(`/sign-in?next=${encodeURIComponent(path)}`);
    else if (isWrongRole) router.replace(user?.role === "ORGANIZER" ? "/organizer" : "/");
  }, [user, isWrongRole, path, router]);
  return user && !isWrongRole ? user : undefined;
}
