"use client";

/**
 * /admin/remittance — per-customer-order payment breakdown (client Dec-2 #B + follow-ups).
 *
 * One card per customer order (a multi-vendor cart is grouped into ONE payment).
 * Each card shows what the buyer paid, the customer's shipping, and the
 * Flutterwave service fee for that charge. Per vendor it shows the product
 * payout, that vendor's allocated share of the Flutterwave fee, and the NET
 * payout (product − fee share). USA Errands does not charge vendors a platform
 * fee, so there's no "platform fee" column — the amount kept is the shipping.
 *
 * Filterable by paid date, with a row cap (Load more).
 */

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { api } from "@/lib/api-client";

interface VendorLeg {
  reference: string;
  vendorName: string;
  productPayoutCents: number;
  feeShareCents: number;
  netPayoutCents: number;
  payoutStatus: string;
  status: string;
}

interface RemittanceGroup {
  groupKey: string;
  reference: string;
  buyerName: string | null;
  buyerEmail: string;
  createdAt: string;
  paidAt: string | null;
  currency: string;
  buyerPaidCents: number;
  shippingKeptCents: number;
  processorFeeCents: number | null;
  vendors: VendorLeg[];
}

function money(cents: number, currency = "USD"): string {
  return `${currency === "USD" ? "$" : ""}${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function payoutTone(status: string): string {
  switch (status) {
    case "PAID":
      return "bg-success/10 text-success";
    case "HELD":
    case "PENDING":
      return "bg-amber/10 text-amber";
    case "FAILED":
      return "bg-error/10 text-error";
    default:
      return "bg-cream-soft text-text-muted";
  }
}

export default function AdminRemittancePage(): JSX.Element {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [limit, setLimit] = useState(50);
  const [search, setSearch] = useState("");

  const q = useQuery({
    queryKey: ["admin", "remittance", from, to, limit],
    queryFn: () => {
      const qs = new URLSearchParams();
      qs.set("limit", String(limit));
      if (from) qs.set("from", from);
      if (to) qs.set("to", to);
      return api.get<RemittanceGroup[]>(`/admin/storefront/orders/remittance?${qs.toString()}`);
    },
    placeholderData: keepPreviousData,
  });

  const all = q.data ?? [];
  // Client-side search over the loaded rows: order reference, buyer name/email,
  // or any vendor name in the order.
  const needle = search.trim().toLowerCase();
  const groups = needle
    ? all.filter((g) => {
        const hay = [
          g.reference,
          g.buyerName ?? "",
          g.buyerEmail,
          ...g.vendors.map((v) => `${v.vendorName} ${v.reference}`),
        ]
          .join(" ")
          .toLowerCase();
        return hay.includes(needle);
      })
    : all;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="  Finance"
        title="Remittance"
        description="How each customer order is split across vendors, what the customer paid for shipping, and what Flutterwave charged on the payment."
      />

      {/* Filters: search + date */}
      <div className="flex flex-wrap items-end gap-4 rounded-md border border-line bg-white p-4">
        <Field label="Search (order, buyer, vendor)">
          <Input
            type="search"
            placeholder="SF-000054, buyer email, OUTLANDISH…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Field>
        <Field label="Paid from">
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Paid to">
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        {from || to || search ? (
          <button
            type="button"
            onClick={() => {
              setFrom("");
              setTo("");
              setSearch("");
            }}
            className="h-11 rounded-sm border border-line-strong bg-white px-4 font-mono text-mono-label uppercase tracking-[1.2px] text-text-muted hover:text-ink"
          >
            Clear
          </button>
        ) : null}
        <div className="ml-auto font-mono text-[11px] uppercase tracking-[1.2px] text-text-muted">
          {groups.length} order{groups.length === 1 ? "" : "s"}
          {needle && groups.length !== all.length ? ` of ${all.length}` : ""}
        </div>
      </div>

      {q.isLoading ? (
        <div className="font-mono text-mono-label uppercase text-text-muted">Loading…</div>
      ) : q.error ? (
        <div className="rounded-md border-l-4 border-error bg-error/10 px-5 py-4 text-body-sm text-text">
          Couldn&apos;t load remittance data.
        </div>
      ) : groups.length === 0 ? (
        <div className="rounded-md border border-line bg-cream-soft p-6 text-body-sm text-text-muted">
          No paid orders in this range.
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {groups.map((g) => {
            const grossPayout = g.vendors.reduce((s, v) => s + v.productPayoutCents, 0);
            const netPayout = g.vendors.reduce((s, v) => s + v.netPayoutCents, 0);
            return (
              <section key={g.groupKey} className="rounded-md border border-line bg-white p-5">
                <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
                  <div>
                    <div className="font-mono text-mono-label uppercase tracking-[1.2px] text-text-muted">
                      {g.reference}
                      {g.vendors.length > 1 ? ` · ${g.vendors.length} vendors` : ""}
                    </div>
                    <div className="mt-1 text-body text-ink">{g.buyerName ?? g.buyerEmail}</div>
                    <div className="text-caption text-text-muted">
                      {g.paidAt ? new Date(g.paidAt).toLocaleString() : "—"}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-caption text-text-muted">Buyer paid</div>
                    <div className="text-h3 font-semibold text-ink">
                      {money(g.buyerPaidCents, g.currency)}
                    </div>
                    <div className="mt-1 text-caption text-text-muted">
                      Shipping: <span className="text-ink">{money(g.shippingKeptCents, g.currency)}</span>
                      {"  ·  "}
                      Flutterwave fee (incl. VAT):{" "}
                      <span className={g.processorFeeCents == null ? "text-text-muted" : "text-ink"}>
                        {g.processorFeeCents == null
                          ? "not reported"
                          : money(g.processorFeeCents, g.currency)}
                      </span>
                    </div>
                  </div>
                </header>

                <div className="mt-3 overflow-x-auto">
                  <table className="w-full border-collapse text-body-sm">
                    <thead>
                      <tr className="text-left font-mono text-[11px] uppercase tracking-[1.2px] text-text-muted">
                        <th className="py-2 pr-3">Vendor</th>
                        <th className="py-2 pr-3">Sub-order</th>
                        <th className="py-2 pr-3 text-right">Product</th>
                        <th className="py-2 pr-3 text-right">Flutterwave cut</th>
                        <th className="py-2 pr-3 text-right">Net payout</th>
                        <th className="py-2 pr-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {g.vendors.map((v) => (
                        <tr key={v.reference}>
                          <td className="py-2 pr-3 text-ink">{v.vendorName}</td>
                          <td className="py-2 pr-3 font-mono text-[12px] text-text-muted">
                            {v.reference}
                          </td>
                          <td className="py-2 pr-3 text-right text-text">
                            {money(v.productPayoutCents, g.currency)}
                          </td>
                          <td className="py-2 pr-3 text-right text-text-muted">
                            {v.feeShareCents ? `−${money(v.feeShareCents, g.currency)}` : "—"}
                          </td>
                          <td className="py-2 pr-3 text-right font-semibold text-ink">
                            {money(v.netPayoutCents, g.currency)}
                          </td>
                          <td className="py-2 pr-3">
                            <span
                              className={
                                "inline-block rounded-sm px-2 py-0.5 font-mono text-[10px] uppercase tracking-[1px] " +
                                payoutTone(v.payoutStatus)
                              }
                            >
                              {v.payoutStatus}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-line font-semibold text-ink">
                        <td className="py-2 pr-3" colSpan={2}>
                          Totals
                        </td>
                        <td className="py-2 pr-3 text-right">{money(grossPayout, g.currency)}</td>
                        <td className="py-2 pr-3 text-right text-text-muted">
                          {g.processorFeeCents ? `−${money(g.processorFeeCents, g.currency)}` : "—"}
                        </td>
                        <td className="py-2 pr-3 text-right">{money(netPayout, g.currency)}</td>
                        <td className="py-2 pr-3" />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </section>
            );
          })}

          {groups.length >= limit ? (
            <button
              type="button"
              onClick={() => setLimit((n) => n + 50)}
              className="mx-auto rounded-sm border border-line-strong bg-white px-5 py-2 font-mono text-mono-label uppercase tracking-[1.2px] text-ink hover:border-ink"
            >
              Load more
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
