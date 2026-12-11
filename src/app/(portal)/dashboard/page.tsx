"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { StatusPill } from "@/components/ui/status-pill";
import { api } from "@/lib/api-client";

interface VendorMe {
  id: string;
  businessName: string;
  country: string;
  kycStatus: "PENDING" | "IN_PROGRESS" | "REQUIRES_RESUBMISSION" | "APPROVED" | "REJECTED" | "EXPIRED";
  agreementAcceptedAt: string | null;
  agreementVersion: string | null;
  status: "PENDING_KYC" | "ACTIVE" | "SUSPENDED" | "CLOSED";
  createdAt: string;
}

const KYC_TONE = {
  PENDING: "warning",
  IN_PROGRESS: "info",
  REQUIRES_RESUBMISSION: "warning",
  APPROVED: "success",
  REJECTED: "error",
  EXPIRED: "error",
} as const;

export default function DashboardPage() {
  const meQ = useQuery({
    queryKey: ["vendors", "me"],
    queryFn: () => api.get<VendorMe>("/vendors/me"),
  });

  // Catalogue tile — total ACTIVE products. The list endpoint caps
  // limit at 100 server-side; we ask for that ceiling so a vendor with
  // up to 100 active products gets a precise count without paginating.
  // For vendors beyond 100 we'd need a dedicated count endpoint, but
  // that's a v2 concern. Requesting more than 100 was the bug that
  // made this tile show 0 — Zod rejected the query with a 400, React
  // Query treated `data` as undefined, and the `?? 0` fallback fired.
  const productsQ = useQuery({
    queryKey: ["products", "overview-count"],
    queryFn: () =>
      api.get<{
        items: Array<{ id: string; status: "ACTIVE" | "ARCHIVED" }>;
        nextCursor: string | null;
      }>("/products?limit=100"),
    staleTime: 30_000,
  });

  // Inbound tile — PSNs CURRENTLY IN FLIGHT, not the lifetime total.
  // A vendor whose only shipment has already been received should see
  // 0 here, not 1; "Inbound" means "shipments the warehouse hasn't
  // closed out yet". Filter client-side so the query works on any
  // backend version (the comma-separated multi-status filter only
  // landed on the API today). Limit capped at 100 — same Zod max as
  // the products list above; requesting more silently 400s.
  const psnQ = useQuery({
    queryKey: ["psns", "overview-count"],
    queryFn: () =>
      api.get<{
        items: Array<{ id: string; status: string }>;
        nextCursor: string | null;
      }>("/psns?limit=100"),
    staleTime: 30_000,
  });

  // Inventory tile — total ACTIVE storage boxes on hand (per-box model,
  // migration 0035). Includes both billing boxes and bundled-with-
  // pallet boxes, so the vendor sees the full physical footprint
  // they're storing rather than just the boxes that bill directly.
  // Falls back to dash on error so a transient failure doesn't crash
  // the dashboard.
  const recurringQ = useQuery({
    queryKey: ["wallet", "recurring-storage", "overview"],
    queryFn: () =>
      api.get<{ activeSkuCount: number }>("/vendors/me/recurring-storage"),
    staleTime: 30_000,
    retry: 0,
  });

  const me = meQ.data;
  const productsCount =
    productsQ.data?.items.filter((p) => p.status === "ACTIVE").length ?? 0;
  // PSNs still in flight from the vendor's perspective — anything not
  // yet sealed by admin receiving. PARTIALLY_RECEIVED is terminal under
  // the single-shot receive policy (admin's Accept sealed it), so it
  // belongs in the history view, not the inbound tile.
  const IN_FLIGHT_STATUSES = new Set([
    "DRAFT",
    "SUBMITTED",
    "AWAITING_RECEIPT",
    "HOLD",
  ]);
  const psnCount =
    psnQ.data?.items.filter((p) => IN_FLIGHT_STATUSES.has(p.status)).length ?? 0;
  // Inventory: null while loading or on error → render as "—". Zero
  // is a legitimate value (no stock received yet) and renders as "0".
  const inventoryCount =
    recurringQ.isError || recurringQ.data == null
      ? null
      : recurringQ.data.activeSkuCount;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow="  Overview"
        title={me ? me.businessName : "Welcome"}
        description={
          me
            ? `Account active since ${new Date(me.createdAt).toLocaleDateString("en-US", {
                month: "long",
                day: "numeric",
                year: "numeric",
              })}.`
            : "Loading account…"
        }
        actions={
          me ? <StatusPill tone={KYC_TONE[me.kycStatus]}>{`KYC: ${me.kycStatus.replace("_", " ")}`}</StatusPill> : null
        }
      />

      {me ? <VerificationCard me={me} /> : null}

      <section className="grid gap-4 md:grid-cols-3">
        <Tile
          eyebrow=" Catalogue"
          value={productsCount.toString()}
          unit={productsCount === 1 ? "active product" : "active products"}
          ctaHref="/products"
          ctaLabel="Manage products"
        />
        <Tile
          eyebrow="Inbound"
          value={psnCount.toString()}
          unit={psnCount === 1 ? "in-flight PSN" : "in-flight PSNs"}
          ctaHref="/psn"
          ctaLabel="View PSNs"
        />
        <Tile
          eyebrow="  Inventory"
          value={inventoryCount == null ? "—" : inventoryCount.toString()}
          unit={
            inventoryCount === 1 ? "box on hand" : "boxes on hand"
          }
          ctaHref="/inventory"
          ctaLabel="Open inventory"
        />
      </section>

      <OrderStats />

      <BestSellers />
    </div>
  );
}

// ---------------------------------------------------------------------------
// OrderStats — total orders processed + a count for each fulfillment stage,
// with an optional date window (client Dec task: mirror the super-admin's
// "order by status and total" on the vendor overview).
// ---------------------------------------------------------------------------

const ORDER_STAGES: Array<{ key: string; label: string }> = [
  { key: "PENDING_PACKING", label: "Pending packing" },
  { key: "ON_HOLD", label: "On hold" },
  { key: "ALLOCATED", label: "Allocated" },
  { key: "LABEL_PURCHASED", label: "Label purchased" },
  { key: "PICKING", label: "Picking" },
  { key: "PACKED", label: "Packed" },
  { key: "SHIPPED", label: "Shipped" },
  { key: "IN_TRANSIT", label: "In transit" },
  { key: "DELIVERED", label: "Delivered" },
  { key: "HANDED_OFF", label: "Handed off" },
  { key: "EXCEPTION", label: "Exception" },
  { key: "CANCELLED", label: "Cancelled" },
  { key: "RETURNED", label: "Returned" },
];

function OrderStats(): JSX.Element {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const q = useQuery({
    queryKey: ["orders", "status-counts", { from, to }],
    queryFn: () => {
      const p = new URLSearchParams();
      if (from) p.set("from", from);
      if (to) p.set("to", to);
      return api.get<{ byStatus: Record<string, number>; total: number }>(
        `/orders/status-counts${p.toString() ? `?${p.toString()}` : ""}`,
      );
    },
  });
  const by = q.data?.byStatus ?? {};
  return (
    <section className="rounded-md border border-line bg-white p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="font-mono text-mono-eyebrow uppercase text-amber">Orders</div>
          <div className="text-h3 font-semibold text-ink">
            {q.data?.total ?? 0} total{from || to ? " in range" : " processed"}
          </div>
        </div>
        <div className="flex items-end gap-2">
          <Field label="From">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-10" />
          </Field>
          <Field label="To">
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-10" />
          </Field>
          {from || to ? (
            <button
              type="button"
              onClick={() => {
                setFrom("");
                setTo("");
              }}
              className="h-10 rounded-sm border border-line px-3 font-mono text-[11px] uppercase tracking-[1.2px] text-text-muted hover:text-ink"
            >
              Clear
            </button>
          ) : null}
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
        {ORDER_STAGES.map((s) => (
          <div key={s.key} className="rounded-sm border border-line bg-cream/30 px-3 py-2">
            <div className="font-mono text-[11px] uppercase tracking-[1px] text-text-muted">{s.label}</div>
            <div className="text-h3 font-semibold tabular-nums text-ink">{by[s.key] ?? 0}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// BestSellers — order status report below the overview tiles.
//
// Shows the vendor's fastest-moving products over a chosen window so they
// can see what's selling. Presets (7 / 30 / 90 days, all time) plus a
// custom date range. Units sold = outbound order-line quantity on real
// orders (drafts/cancelled excluded), newest-first by volume.
// ---------------------------------------------------------------------------

type RangePreset = "7" | "30" | "90" | "all" | "custom";

interface TopProduct {
  productId: string;
  productCode: string;
  productName: string;
  unitsSold: number;
  orderCount: number;
}

function startOfDaysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

function BestSellers(): JSX.Element {
  const [preset, setPreset] = useState<RangePreset>("30");
  const [customFrom, setCustomFrom] = useState<string>("");
  const [customTo, setCustomTo] = useState<string>("");

  // Resolve the preset/custom selection into ISO from/to for the API.
  let from: string | undefined;
  let to: string | undefined;
  if (preset === "7") from = startOfDaysAgo(7);
  else if (preset === "30") from = startOfDaysAgo(30);
  else if (preset === "90") from = startOfDaysAgo(90);
  else if (preset === "custom") {
    from = customFrom ? new Date(customFrom).toISOString() : undefined;
    // Include the whole "to" day by pushing to end-of-day.
    if (customTo) {
      const t = new Date(customTo);
      t.setHours(23, 59, 59, 999);
      to = t.toISOString();
    }
  }

  const params = new URLSearchParams();
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  params.set("limit", "10");

  const q = useQuery({
    queryKey: ["vendors", "top-products", { from, to }],
    queryFn: () =>
      api.get<{ items: TopProduct[]; from: string | null; to: string | null }>(
        `/vendors/me/top-products?${params.toString()}`,
      ),
    staleTime: 30_000,
  });

  const presets: Array<{ key: RangePreset; label: string }> = [
    { key: "7", label: "7 days" },
    { key: "30", label: "30 days" },
    { key: "90", label: "90 days" },
    { key: "all", label: "All time" },
    { key: "custom", label: "Custom" },
  ];

  return (
    <section className="flex flex-col gap-4 rounded-md border border-line bg-white p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="font-mono text-mono-eyebrow uppercase text-amber">Order report</div>
          <h2 className="mt-1 text-h3 font-medium text-ink">Best-selling products</h2>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {presets.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setPreset(p.key)}
              className={
                "rounded-full px-3 py-1.5 font-mono text-[11px] uppercase tracking-[1.2px] transition-colors " +
                (preset === p.key
                  ? "bg-ink text-text-inv"
                  : "border border-line text-text-muted hover:border-line-strong hover:text-ink")
              }
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {preset === "custom" ? (
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[11px] uppercase tracking-[1.2px] text-text-muted">From</span>
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="h-10 rounded-md border border-line bg-cream-soft px-3 text-body-sm"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[11px] uppercase tracking-[1.2px] text-text-muted">To</span>
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="h-10 rounded-md border border-line bg-cream-soft px-3 text-body-sm"
            />
          </label>
        </div>
      ) : null}

      {q.isLoading ? (
        <div className="font-mono text-mono-label uppercase text-text-muted">Loading…</div>
      ) : q.isError ? (
        <div className="rounded-md border-l-4 border-error bg-error/10 px-4 py-3 text-body-sm text-error">
          Couldn&apos;t load the report. Try again in a moment.
        </div>
      ) : !q.data || q.data.items.length === 0 ? (
        <div className="rounded-md border border-dashed border-line px-4 py-8 text-center text-body-sm text-text-muted">
          No sales in this period yet.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full text-body-sm">
            <thead className="bg-cream-soft">
              <tr className="text-left font-mono text-[11px] uppercase tracking-[1.2px] text-text-muted">
                <th className="px-4 py-2">#</th>
                <th className="px-4 py-2">Product</th>
                <th className="px-4 py-2 text-right">Units sold</th>
                <th className="px-4 py-2 text-right">Orders</th>
              </tr>
            </thead>
            <tbody>
              {q.data.items.map((p, i) => (
                <tr key={p.productId} className="border-t border-line">
                  <td className="px-4 py-2 tabular-nums text-text-muted">{i + 1}</td>
                  <td className="px-4 py-2">
                    <div className="flex flex-col">
                      <span className="text-ink">{p.productName}</span>
                      <span className="font-mono text-caption text-text-muted">{p.productCode}</span>
                    </div>
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums font-medium text-ink">
                    {p.unitsSold.toLocaleString()}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums text-text-muted">
                    {p.orderCount.toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Tile(props: {
  eyebrow: string;
  value: string;
  unit: string;
  ctaHref: string;
  ctaLabel: string;
}) {
  return (
    <Link
      href={props.ctaHref}
      className="group flex flex-col gap-3 rounded-md border border-line bg-white p-6 transition-colors duration-fast ease-out hover:border-line-strong"
    >
      <div className="font-mono text-mono-eyebrow uppercase text-amber">{props.eyebrow}</div>
      <div className="flex items-baseline gap-2">
        <span className="text-display-lg font-medium tabular-nums text-ink">{props.value}</span>
        <span className="font-mono text-mono-label uppercase text-text-muted">{props.unit}</span>
      </div>
      <span className="mt-2 font-mono text-[11px] uppercase tracking-[1.2px] text-text-muted group-hover:text-ink">
        {props.ctaLabel} →
      </span>
    </Link>
  );
}

// ---------------------------------------------------------------------------
// VerificationCard — first-class dashboard surface for the KYC flow.
//
// Why a card and not the previous thin banner: when a vendor lands on the
// dashboard for the first time, the banner is easy to skim past. KYC is the
// thing they have to do BEFORE the platform is useful, so it gets the same
// visual weight as Catalogue / Inbound / Inventory below.
//
// The card's content adapts to status:
//   PENDING / EXPIRED                 → green-light to start
//   IN_PROGRESS                       → "in review, sit tight"
//   REQUIRES_RESUBMISSION             → "fix and resubmit"
//   REJECTED                          → "contact support"
//   APPROVED                          → card is hidden (account is verified)
// ---------------------------------------------------------------------------

interface VerificationCardCopy {
  /** Border + accent color. */
  tone: "amber" | "error" | "success";
  /** Mono-eyebrow text above the headline. */
  eyebrow: string;
  /** Big headline. */
  title: string;
  /** Body paragraph. */
  body: string;
  /** Primary CTA (omit for terminal states like APPROVED / hidden). */
  cta: { label: string; href: string } | null;
}

function copyForStatus(
  status: VendorMe["kycStatus"],
  agreementAcceptedAt: string | null,
): VerificationCardCopy | null {
  switch (status) {
    case "APPROVED":
      if (!agreementAcceptedAt) {
        // KYC done, but the vendor agreement is still unsigned — they're
        // still locked out of shipping. Route the operator straight to
        // the page that *actually accepts the agreement* (the legal
        // vendor-agreement view, which has a sign + accept button). The
        // older copy here sent them to /settings, which only displays
        // the acceptance status and has no signing action — vendors
        // reported it felt like a dead-end "page isn't here" moment.
        return {
          tone: "amber",
          eyebrow: "Verification · One step left",
          title: "Accept the vendor agreement to activate your account.",
          body: "Your KYC is approved. Read and accept the vendor agreement to unlock shipments and orders.",
          cta: { label: "Read & accept →", href: "/legal/vendor-agreement" },
        };
      }
      // Verified + agreement signed — no need to nag. Card is hidden.
      return null;
    case "IN_PROGRESS":
      return {
        tone: "amber",
        eyebrow: "Verification · In review",
        title: "We're verifying your business.",
        body: "Our team is reviewing your details. Most accounts are verified within one business day. We'll email you the result.",
        cta: { label: "View status →", href: "/verification" },
      };
    case "REQUIRES_RESUBMISSION":
      return {
        tone: "amber",
        eyebrow: "Verification · Action needed",
        title: "Almost there — small fixes needed.",
        body: "Our reviewer left a note. Address it and resubmit; we'll re-review automatically.",
        cta: { label: "See note & resubmit →", href: "/verification" },
      };
    case "REJECTED":
      return {
        tone: "error",
        eyebrow: "Verification · Declined",
        title: "We couldn't verify your account.",
        body: "Reach out if you have additional documentation that addresses our reviewer's note.",
        cta: { label: "Contact support →", href: "mailto:hello@myusaerrands.com" },
      };
    case "EXPIRED":
      return {
        tone: "amber",
        eyebrow: "Verification · Expired",
        title: "Your verification expired.",
        body: "Confirm your details are current, then resubmit for a fresh review.",
        cta: { label: "Resubmit →", href: "/verification" },
      };
    case "PENDING":
    default:
      return {
        tone: "amber",
        eyebrow: "Verification · Required",
        title: "Verify your business to unlock the platform.",
        body: "You can't ship inventory in or place orders until your account is verified. It usually takes one business day once you submit.",
        cta: { label: "Start verification →", href: "/verification" },
      };
  }
}

const TONE_STYLES: Record<VerificationCardCopy["tone"], { border: string; accent: string }> = {
  amber: { border: "border-amber", accent: "text-amber" },
  error: { border: "border-error", accent: "text-error" },
  success: { border: "border-success", accent: "text-success" },
};

function VerificationCard({ me }: { me: VendorMe }) {
  const copy = copyForStatus(me.kycStatus, me.agreementAcceptedAt);
  if (!copy) return null;
  const styles = TONE_STYLES[copy.tone];

  return (
    <section
      className={`rounded-md border-l-4 ${styles.border} bg-white p-6`}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-prose">
          <div
            className={`font-mono text-mono-eyebrow uppercase ${styles.accent}`}
          >
            {copy.eyebrow}
          </div>
          <h2 className="mt-2 text-h2 font-semibold text-ink">{copy.title}</h2>
          <p className="mt-2 text-body-sm text-text-muted">{copy.body}</p>
        </div>
        {copy.cta ? (
          <Link
            href={copy.cta.href}
            className={`shrink-0 self-start whitespace-nowrap rounded-sm bg-ink px-5 py-3 font-mono text-[11px] uppercase tracking-[1.4px] text-text-inv transition-colors duration-fast ease-out hover:bg-ink/90`}
          >
            {copy.cta.label}
          </Link>
        ) : null}
      </div>
    </section>
  );
}
