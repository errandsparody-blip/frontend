"use client";

/**
 * One-click return cancellation. The return confirmation email links here with
 * ?token=… — we POST it to the API, which cancels the request while it's still
 * under review. No login required; the token is the authorization.
 */
import { Check, X } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

import { BackLink } from "@/components/ui/back-link";
import { marketplaceApi } from "@/lib/storefront-api";

type State =
  | { kind: "loading" }
  | { kind: "done"; reference: string }
  | { kind: "error"; message: string };

function CancelInner() {
  const token = useSearchParams().get("token") ?? "";
  const [state, setState] = useState<State>({ kind: "loading" });
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return; // guard React strict-mode double-invoke
    ran.current = true;
    if (!token) {
      setState({ kind: "error", message: "This cancel link is missing its token." });
      return;
    }
    marketplaceApi
      .returnsCancel(token)
      .then((r) => setState({ kind: "done", reference: r.reference }))
      .catch((err) =>
        setState({
          kind: "error",
          message:
            (err as Error)?.message ??
            "We couldn't cancel this return. It may already have been processed.",
        }),
      );
  }, [token]);

  return (
    <div className="mx-auto max-w-xl py-8">
      <BackLink href="/marketplace" label="Back to marketplace" />
      <div className="rounded-2xl border border-line bg-white p-8 text-center">
        {state.kind === "loading" && (
          <>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">Cancelling your return…</h1>
            <p className="mt-3 text-body-sm text-text-muted">One moment.</p>
          </>
        )}
        {state.kind === "done" && (
          <>
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-success/10 text-success">
              <Check className="h-6 w-6" aria-hidden />
            </span>
            <h1 className="mt-4 text-2xl font-semibold tracking-tight text-ink">Return cancelled</h1>
            <p className="mt-3 text-body-sm text-text-muted">
              Your return request{" "}
              <span className="font-medium text-ink">{state.reference}</span> has been cancelled. No
              further action is needed. If you change your mind, you can open a new return from the{" "}
              <Link href="/marketplace/returns" className="underline">
                returns page
              </Link>{" "}
              while your order is still within its return window.
            </p>
          </>
        )}
        {state.kind === "error" && (
          <>
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-error/10 text-error">
              <X className="h-6 w-6" aria-hidden />
            </span>
            <h1 className="mt-4 text-2xl font-semibold tracking-tight text-ink">
              Couldn&apos;t cancel
            </h1>
            <p className="mt-3 text-body-sm text-text-muted">{state.message}</p>
          </>
        )}
      </div>
    </div>
  );
}

export default function CancelReturnPage() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-xl py-8" />}>
      <CancelInner />
    </Suspense>
  );
}
