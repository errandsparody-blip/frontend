"use client";

/**
 * /admin/remittance — per-customer-order payment breakdown (client Dec-2 #B).
 *
 * One card per customer order (a multi-vendor cart is grouped into ONE order,
 * because the buyer paid one charge). Each card shows what the buyer paid, the
 * Flutterwave service fee for that charge, and a per-vendor split: the product
 * payout each vendor receives, the platform fee USA Errands keeps
 * (shipping + fulfillment + tax), and the payout status.
 *
 * This is the view the client needs to confirm "how payment to each vendor is
 * remitted and what service fee Flutterwave charges" before switching to live.
 */

import { useQuery } from "@tanstack/react-query";

import { PageHeader } from "@/components/ui/page-header";
import { api } from "@/lib/api-client";

interface VendorLeg {
  reference: string;
  vendorName: string;
  productPayoutCents: number;
  platformFeeCents: number;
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
  const q = useQuery({
    queryKey: ["admin", "remittance"],
    queryFn: () => api.get<RemittanceGroup[]>("/admin/storefront/orders/remittance?limit=50"),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="  Finance"
        title="Remittance"
        description="How each customer order is split across vendors, and what Flutterwave charged on the payment."
      />

      {q.isLoading ? (
        <div className="font-mono text-mono-label uppercase text-text-muted">Loading…</div>
      ) : q.error ? (
        <div className="rounded-md border-l-4 border-error bg-error/10 px-5 py-4 text-body-sm text-text">
          Couldn&apos;t load remittance data.
        </div>
      ) : (q.data ?? []).length === 0 ? (
        <div className="rounded-md border border-line bg-cream-soft p-6 text-body-sm text-text-muted">
          No paid orders yet. Once a marketplace or storefront order is paid, its
          per-vendor split and the Flutterwave fee will show here.
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {(q.data ?? []).map((g) => {
            const vendorPayout = g.vendors.reduce((s, v) => s + v.productPayoutCents, 0);
            const platformKept = g.vendors.reduce((s, v) => s + v.platformFeeCents, 0);
            return (
              <section key={g.groupKey} className="rounded-md border border-line bg-white p-5">
                <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
                  <div>
                    <div className="font-mono text-mono-label uppercase tracking-[1.2px] text-text-muted">
                      {g.reference}
                      {g.vendors.length > 1 ? ` · ${g.vendors.length} vendors` : ""}
                    </div>
                    <div className="mt-1 text-body text-ink">
                      {g.buyerName ?? g.buyerEmail}
                    </div>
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
                      Flutterwave fee:{" "}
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
                        <th className="py-2 pr-3 text-right">Vendor payout</th>
                        <th className="py-2 pr-3 text-right">Platform fee</th>
                        <th className="py-2 pr-3">Payout</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {g.vendors.map((v) => (
                        <tr key={v.reference}>
                          <td className="py-2 pr-3 text-ink">{v.vendorName}</td>
                          <td className="py-2 pr-3 font-mono text-[12px] text-text-muted">
                            {v.reference}
                          </td>
                          <td className="py-2 pr-3 text-right text-ink">
                            {money(v.productPayoutCents, g.currency)}
                          </td>
                          <td className="py-2 pr-3 text-right text-text">
                            {money(v.platformFeeCents, g.currency)}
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
                        <td className="py-2 pr-3 text-right">{money(vendorPayout, g.currency)}</td>
                        <td className="py-2 pr-3 text-right">{money(platformKept, g.currency)}</td>
                        <td className="py-2 pr-3" />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
