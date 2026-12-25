"use client";

/**
 * Storefront earnings panel (client Dec-2 follow-up). Shared by the storefront
 * hub (/storefront) and the standalone Earnings page (/storefront/earnings).
 *
 * Shows the vendor's payouts NET of the Flutterwave fee: three stats (On the
 * way, Paid out, Flutterwave fees) and Upcoming/Paid tables with Product →
 * Flutterwave fee → "You get" per order, filterable by paid date with a row cap.
 * USA Errands charges no platform fee — the only deduction is payment processing.
 */

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Wallet } from "lucide-react";
import { useState, type JSX } from "react";

import { api } from "@/lib/api-client";

interface EarningsRow {
  reference: string;
  grossCents: number;
  feeShareCents: number;
  amountCents: number;
  releaseAt?: string | null;
  paidAt?: string | null;
  status?: string;
}
interface Earnings {
  heldCents: number;
  paidCents: number;
  feeCents: number;
  currency: string;
  upcoming: EarningsRow[];
  recentPaid: EarningsRow[];
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (cents: number): string => usd.format((cents ?? 0) / 100);
const shortDate = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "—";

export function StorefrontEarningsPanel(): JSX.Element {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [limit, setLimit] = useState(25);
  const [q, setQ] = useState("");

  const earnings = useQuery({
    queryKey: ["storefront-earnings", from, to, limit],
    queryFn: () => {
      const qs = new URLSearchParams();
      qs.set("limit", String(limit));
      if (from) qs.set("from", from);
      if (to) qs.set("to", to);
      return api.get<Earnings>(`/storefront/earnings?${qs.toString()}`);
    },
    placeholderData: keepPreviousData,
  });
  const e = earnings.data;

  const inputCls =
    "h-9 rounded-md border border-line bg-white px-2 text-[13px] text-ink outline-none focus:border-ink";

  return (
    <section className="mb-8 rounded-2xl border border-line bg-white p-5 shadow-1">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-cream-soft text-ink">
          <Wallet className="h-4 w-4" aria-hidden />
        </span>
        <h2 className="text-[15px] font-semibold text-ink">Earnings</h2>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <input
            type="text"
            aria-label="Filter by order number"
            placeholder="Filter by order…"
            value={q}
            onChange={(ev) => setQ(ev.target.value)}
            className={inputCls}
          />
          <input
            type="date"
            aria-label="From date"
            value={from}
            onChange={(ev) => setFrom(ev.target.value)}
            className={inputCls}
          />
          <span className="text-[12px] text-text-muted">to</span>
          <input
            type="date"
            aria-label="To date"
            value={to}
            onChange={(ev) => setTo(ev.target.value)}
            className={inputCls}
          />
          {from || to || q ? (
            <button
              type="button"
              onClick={() => {
                setFrom("");
                setTo("");
                setQ("");
              }}
              className="text-[12px] text-text-muted underline"
            >
              Clear
            </button>
          ) : null}
        </div>
      </div>

      {earnings.isLoading ? (
        <p className="text-[13px] text-text-muted">Loading your earnings…</p>
      ) : earnings.isError || !e ? (
        <p className="text-[13px] text-text-muted">Your earnings will show here after your first sale.</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-line bg-cream-soft/40 p-4">
              <div className="font-mono text-[10px] uppercase tracking-[1.4px] text-text-subtle">On the way</div>
              <div className="mt-1 text-2xl font-semibold tracking-tight text-ink">{money(e.heldCents)}</div>
              <div className="mt-1 text-[12px] text-text-muted">Held until your return window closes, then paid out.</div>
            </div>
            <div className="rounded-xl border border-line bg-cream-soft/40 p-4">
              <div className="font-mono text-[10px] uppercase tracking-[1.4px] text-text-subtle">Paid out</div>
              <div className="mt-1 text-2xl font-semibold tracking-tight text-ink">{money(e.paidCents)}</div>
              <div className="mt-1 text-[12px] text-text-muted">Already sent to your account.</div>
            </div>
            <div className="rounded-xl border border-line bg-cream-soft/40 p-4">
              <div className="font-mono text-[10px] uppercase tracking-[1.4px] text-text-subtle">
                Flutterwave fees
              </div>
              <div className="mt-1 text-2xl font-semibold tracking-tight text-ink">{money(e.feeCents)}</div>
              <div className="mt-1 text-[12px] text-text-muted">
                Payment processing (incl. VAT) deducted from your share.
              </div>
            </div>
          </div>

          {(() => {
            const needle = q.trim().toLowerCase();
            const match = (r: EarningsRow) =>
              !needle || r.reference.toLowerCase().includes(needle);
            const upcoming = e.upcoming.filter(match);
            const paid = e.recentPaid.filter(match);
            if (needle && upcoming.length === 0 && paid.length === 0) {
              return (
                <p className="mt-4 text-[13px] text-text-muted">No payouts match “{q}”.</p>
              );
            }
            return (
              <>
                {upcoming.length > 0 ? (
                  <EarningsTable title="Upcoming payouts" rows={upcoming} dateLabel="pays out" />
                ) : null}
                {paid.length > 0 ? (
                  <EarningsTable title="Paid out" rows={paid} dateLabel="paid" />
                ) : null}
              </>
            );
          })()}

          {e.upcoming.length >= limit || e.recentPaid.length >= limit ? (
            <button
              type="button"
              onClick={() => setLimit((n) => n + 25)}
              className="mt-4 rounded-md border border-line px-4 py-1.5 text-[12px] font-medium text-ink hover:border-ink"
            >
              Load more
            </button>
          ) : null}

          <p className="mt-3 text-[12px] text-text-subtle">
            Your payout is your product price minus the payment processing (Flutterwave) fee. USA
            Errands picks, packs and ships every storefront order — and does not charge a platform
            fee.
          </p>
        </>
      )}
    </section>
  );
}

/** Earnings line table — gross, Flutterwave fee deducted, net, and the date. */
function EarningsTable({
  title,
  rows,
  dateLabel,
}: {
  title: string;
  rows: EarningsRow[];
  dateLabel: string;
}): JSX.Element {
  return (
    <div className="mt-4">
      <div className="mb-2 font-mono text-[10px] uppercase tracking-[1.4px] text-text-subtle">
        {title}
      </div>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-line text-left font-mono text-[10px] uppercase tracking-[1.2px] text-text-subtle">
              <th className="px-4 py-2">Order</th>
              <th className="px-4 py-2 text-right">Product</th>
              <th className="px-4 py-2 text-right">Flutterwave fee</th>
              <th className="px-4 py-2 text-right">You get</th>
              <th className="px-4 py-2 text-right">{dateLabel}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.reference}>
                <td className="px-4 py-2 font-mono text-text-2">{r.reference}</td>
                <td className="px-4 py-2 text-right text-text">{money(r.grossCents)}</td>
                <td className="px-4 py-2 text-right text-text-muted">
                  {r.feeShareCents ? `−${money(r.feeShareCents)}` : "—"}
                </td>
                <td className="px-4 py-2 text-right font-medium text-ink">{money(r.amountCents)}</td>
                <td className="px-4 py-2 text-right text-text-muted">
                  {shortDate(r.releaseAt ?? r.paidAt ?? null)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
