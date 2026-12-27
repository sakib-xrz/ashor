"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";

/** Only paths inside this site, so a crafted link cannot send people elsewhere after signing in. */
const safePath = (next: string | null) => (next && /^\/(?![/\\])/.test(next) ? next : null);

export function SignInForm() {
  const [isNew, setIsNew] = useState(false);
  const router = useRouter();
  const next = safePath(useSearchParams().get("next"));
  const client = useQueryClient();
  const submit = useMutation({
    mutationFn: (form: FormData) => {
      const input = { email: String(form.get("email")), password: String(form.get("password")) };
      return isNew ? api.register({ ...input, name: String(form.get("name")) }) : api.signIn(input);
    },
    onSuccess: (user) => {
      client.clear();
      client.setQueryData(["me"], user);
      router.replace(next ?? (user.role === "ORGANIZER" ? "/organizer" : "/"));
    },
  });

  return (
    <div className="page grid gap-10 pt-6 pb-20 sm:pt-12 lg:grid-cols-2">
      <h1 className="max-w-[10ch]">{isNew ? "Create your account" : "Sign in to hold seats"}</h1>
      <form
        className="ticket max-w-lg"
        onSubmit={(event) => {
          event.preventDefault();
          submit.mutate(new FormData(event.currentTarget));
        }}
      >
        <div className="grid gap-4 pb-6!">
          {isNew && (
            <div className="grid gap-1.5">
              <Label htmlFor="name" className="text-base">Name</Label>
              <Input id="name" name="name" autoComplete="name" required maxLength={100} />
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="email" className="text-base">Email</Label>
            <Input id="email" name="email" type="email" autoComplete="email" required />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="password" className="text-base">Password</Label>
            <Input id="password" name="password" type="password" autoComplete={isNew ? "new-password" : "current-password"} required minLength={isNew ? 8 : 1} aria-describedby={isNew ? "password-help" : undefined} />
            {isNew && <p id="password-help" className="text-muted-foreground">At least 8 characters.</p>}
          </div>
          {submit.error && <p role="alert" className="font-semibold text-destructive">{submit.error.message}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-3 pt-5!">
          <Button type="submit" size="lg" disabled={submit.isPending}>
            {isNew ? "Create account" : "Sign in"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              submit.reset();
              setIsNew(!isNew);
            }}
          >
            {isNew ? "I have an account" : "Create an account"}
          </Button>
        </div>
      </form>
    </div>
  );
}
