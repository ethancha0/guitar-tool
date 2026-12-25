"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { createClient } from "@/lib/supabase/client";
import { useAccount } from "@/lib/supabase/useAccount";
import { SignInButton } from "./SignInButton";

export function AuthButton() {
  const account = useAccount();
  const [busy, setBusy] = useState(false);

  if (account.status === "unconfigured") return null;

  async function signOut() {
    setBusy(true);
    const supabase = createClient();
    // Only here. The default also ends the session on every other device.
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) console.error("[AuthButton] sign-out failed", error);
    setBusy(false);
  }

  // "Sign in" before the stored session has been read tells someone who is
  // signed in that they aren't, on every visit.
  if (account.status === "loading") {
    return <span aria-hidden className="h-11 w-[86px]" />;
  }

  if (account.status !== "signed-in") {
    return (
      <SignInButton
        variant="ghost"
        aria-label="Sign in with Google"
        className="px-4 font-medium"
      >
        Sign in
      </SignInButton>
    );
  }

  return (
    <div className="flex min-w-0 items-center gap-1">
      <span className="hidden max-w-[240px] truncate px-2 text-sm text-ink-muted md:block">
        {account.user.email}
      </span>
      <Button
        type="button"
        variant="ghost"
        onClick={signOut}
        disabled={busy}
        className="px-4 font-medium"
      >
        Sign out
      </Button>
    </div>
  );
}
