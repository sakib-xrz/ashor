"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "@/hooks/use-session";
import { api } from "@/lib/api";
import { Button } from "./ui/button";

export function SiteHeader() {
  const user = useSession();
  const router = useRouter();
  const client = useQueryClient();

  async function signOut() {
    await api.signOut().catch(() => {});
    client.clear();
    client.setQueryData(["me"], null);
    router.push("/");
  }

  return (
    <header className="page flex items-center justify-between gap-3 py-3">
      <Link href={user?.role === "ORGANIZER" ? "/organizer" : "/"} className="flex items-baseline gap-2 text-2xl max-[350px]:text-lg leading-none font-extrabold [font-stretch:75%]">
        Ashor
        <span lang="bn" className="text-primary">আসর</span>
      </Link>
      <nav aria-label="Main" className="flex min-h-11 items-center gap-1">
        {user?.role === "CUSTOMER" && (
          <Button asChild variant="ghost" size="sm">
            <Link href="/bookings">My bookings</Link>
          </Button>
        )}
        {user && (
          <Button variant="ghost" size="sm" onClick={signOut}>
            Sign out
          </Button>
        )}
        {user === null && (
          <Button asChild variant="outline" size="sm">
            <Link href="/sign-in">Sign in</Link>
          </Button>
        )}
      </nav>
    </header>
  );
}
