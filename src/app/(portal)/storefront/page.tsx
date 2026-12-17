"use client";

/**
 * Storefront hub. The landing page for the vendor storefront area: a short
 * intro, the downloadable guide, and three action cards that route to the
 * real work —
 *   - Setup storefront   → /storefront/setup    (store presentation, payouts,
 *                            go-live, discounts, custom domains)
 *   - Manage products    → /storefront/products
 *   - Storefront orders  → /storefront/orders
 *
 * The old, dense "set everything up on one screen" page now lives at
 * /storefront/setup; this page is deliberately light so vendors land somewhere
 * calm and pick where to go.
 */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { FileText, Package, Settings, ShoppingBag, Wallet, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState, type JSX } from "react";

import { PageHeader } from "@/components/ui/page-header";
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

interface Action {
  href: string;
  title: string;
  description: string;
  Icon: LucideIcon;
}

const ACTIONS: ReadonlyArray<Action> = [
  {
    href: "/storefront/setup",
    title: "Setup storefront",
    description:
      "Your store's name and look, payout account, going live, discount codes, and custom domains.",
    Icon: Settings,
  },
  {
    href: "/storefront/products",
    title: "Manage products",
    description:
      "Add items from your inventory, set prices and variants, and choose what shows in your store.",
    Icon: Package,
  },
  {
    href: "/storefront/orders",
    title: "Storefront orders",
    description:
      "See the orders customers place through your store and how much you earned. We handle fulfillment.",
    Icon: ShoppingBag,
  },
];

export default function StorefrontHubPage(): JSX.Element {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Storefront"
        description="You already have your inventory with us — now let's help you sell it. Peep the guide to get started"
      />

      <EarningsPanel />


      {/* Storefront + marketplace guide (PDF in /public). Opens in a new tab. */}
      <a
        href="/storefront-guide.pdf"
        target="_blank"
        rel="noreferrer"
        className="mb-8 inline-flex items-center gap-2 rounded-full border border-ink bg-ink px-4 py-2 text-[13px] font-semibold text-cream-soft transition-transform hover:-translate-y-0.5"
      >
        <FileText className="h-4 w-4" aria-hidden />
        Read the storefront guide
      </a>

      {/* Three main actions. */}
      <div className="grid gap-4 sm:grid-cols-3">
        {ACTIONS.map(({ href, title, description, Icon }) => (
          <Link
            key={href}
            href={href}
            className="group flex flex-col rounded-2xl border border-line bg-white p-5 shadow-1 transition-transform hover:-translate-y-0.5 hover:shadow-2"
          >
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-cream-soft text-ink">
              <Icon className="h-5 w-5" aria-hidden />
            </span>
            <span className="mt-3 flex items-center gap-1 text-[15px] font-semibold text-ink">
              {title}
              <span
                aria-hidden
                className="translate-x-0 text-text-subtle transition-transform group-hover:translate-x-0.5"
              >
                →
              </span>
            </span>
            <span className="mt-1 text-[13px] leading-relaxed text-text-muted">
              {description}
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}

/**
 * Storefront earnings wallet. Your share of each sale (product price minus the
 * platform fee) is recognised the moment the order is paid. USA Errands holds it
 * until your return window closes (or 24h if you take no returns), then pays it
 * out to your account automatically — so a return or cancellation never leaves
 * you owing money back.
 */
function EarningsPanel(): JSX.Element {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [limit, setLimit] = useState(25);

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
        <div className="ml-auto flex items-center gap-2">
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
          {from || to ? (
            <button
              type="button"
              onClick={() => {
                setFrom("");
                setTo("");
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
                Payment processing deducted from your share.
              </div>
            </div>
          </div>

          {e.upcoming.length > 0 ? (
            <EarningsTable title="Upcoming payouts" rows={e.upcoming} dateLabel="pays out" />
          ) : null}
          {e.recentPaid.length > 0 ? (
            <EarningsTable title="Paid out" rows={e.recentPaid} dateLabel="paid" />
          ) : null}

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
