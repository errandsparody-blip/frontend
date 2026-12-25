"use client";

/**
 * Admin marketplace — super-admin marketplace discount codes
 * (all vendors or a targeted subset) + a cross-vendor storefront orders view.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ErrorBanner } from "@/components/errors/error-banner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { PromptDialog } from "@/components/ui/prompt-dialog";
import { StatusPill } from "@/components/ui/status-pill";
import { api } from "@/lib/api-client";
import { useApiErrorHandler } from "@/lib/errors";

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

/** True when the query is empty or any of the given fields contains it (case-insensitive). */
const rowMatches = (q: string, ...fields: Array<string | number | null | undefined>): boolean => {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return fields.some((f) => String(f ?? "").toLowerCase().includes(needle));
};

/** Small inline row-filter input used across the marketplace admin sections. */
function RowFilter({
  value,
  onChange,
  placeholder,
  count,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  count?: number;
}) {
  return (
    <div className="mb-3 flex items-center gap-2">
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-9 w-full max-w-xs rounded-md border border-line-strong bg-white px-3 text-body-sm text-ink outline-none focus:border-ink"
      />
      {value.trim() ? (
        <span className="font-mono text-[12px] text-text-subtle">{count ?? 0} match{(count ?? 0) === 1 ? "" : "es"}</span>
      ) : null}
    </div>
  );
}

interface MarketplaceCode {
  id: string;
  code: string;
  discount_type: string;
  value_bps: number | null;
  value_cents: number | null;
  active: boolean;
  redemption_count: number;
  vendor_ids: string[];
}
interface AdminStorefrontOrder {
  reference: string;
  business_name: string;
  buyer_email: string;
  status: string;
  // Exact breakdown of what the customer paid.
  product_subtotal_cents: number;
  discount_code: string | null;
  discount_cents: number;
  shipping_cents: number;
  tax_cents: number;
  total_cents: number;
  shipping_speed: string;
  tracking_number: string | null;
  payout_status: string;
  payout_release_at: string | null;
}
interface AdminFailedPayout {
  reference: string;
  business_name: string;
  processor: string;
  total_cents: number;
  platform_fee_cents: number;
  payout_status: string;
  created_at: string;
}

export default function AdminMarketplacePage() {
  const { bannerError, handle, clear } = useApiErrorHandler();
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Marketplace" description="Marketplace discount codes and storefront orders." />
      {bannerError ? (
        <div className="mb-4">
          <ErrorBanner error={bannerError} onAction={() => clear()} />
        </div>
      ) : null}
      <div className="flex flex-col gap-8">
        <FlutterwaveHealthCard />
        <ShipFromCard onError={handle} clearError={clear} />
        <ShippingMarkupCard onError={handle} clearError={clear} />
        <MarketplaceDiscounts onError={handle} clearError={clear} />
        <ReservationSweep onError={handle} clearError={clear} />
        <ReturnsQueue onError={handle} clearError={clear} />
        <FailedPayouts onError={handle} clearError={clear} />
        <StorefrontOrders />
      </div>
    </div>
  );
}

interface CountryMarkup {
  pctBps: number;
  flatCents: number;
}
interface ShippingMarkupMap {
  US: CountryMarkup;
  CA: CountryMarkup;
}

interface ShipFromAddr {
  state: string;
  postalCode: string;
  country?: string;
}
interface ShipFromMap {
  US: ShipFromAddr;
  CA: ShipFromAddr;
}

function ShipFromCard({
  onError,
  clearError,
}: {
  onError: (e: unknown) => void;
  clearError: () => void;
}) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["admin-ship-from"],
    queryFn: () => api.get<ShipFromMap>("/admin/marketplace/ship-from"),
  });
  const [form, setForm] = useState<{
    usState: string;
    usZip: string;
    caState: string;
    caZip: string;
  } | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  if (q.data && form === null) {
    setForm({
      usState: q.data.US.state ?? "",
      usZip: q.data.US.postalCode ?? "",
      caState: q.data.CA.state ?? "",
      caZip: q.data.CA.postalCode ?? "",
    });
  }

  const save = useMutation({
    mutationFn: () => {
      const f = form!;
      return api.put<ShipFromMap>("/admin/marketplace/ship-from", {
        US: { state: f.usState.trim(), postalCode: f.usZip.trim() },
        CA: { state: f.caState.trim(), postalCode: f.caZip.trim() },
      });
    },
    onMutate: clearError,
    onSuccess: async () => {
      setSavedAt(new Date().toLocaleString());
      await qc.invalidateQueries({ queryKey: ["admin-ship-from"] });
    },
    onError,
  });

  const field =
    "h-10 w-28 rounded-sm border border-line-strong bg-white px-3 text-body text-text outline-none focus:border-ink";

  return (
    <section className="rounded-lg border border-line bg-white p-6">
      <h2 className="mb-1 font-mono text-mono-label uppercase tracking-[1.4px] text-text-muted">
        Ship-from address (live rates)
      </h2>
      <p className="mb-4 text-body-sm text-text-muted">
        The warehouse address each country&apos;s live shipping rate is quoted from.
        Canada-stock orders quote from the Canada address (set it below, or Canada falls
        back to the US address). Shippo only needs the state/province + postal code.
      </p>

      {q.isLoading || !form ? (
        <div className="font-mono text-mono-label uppercase text-text-muted">Loading…</div>
      ) : (
        <div className="flex flex-col gap-4">
          {(
            [
              { key: "US", label: "🇺🇸 United States", st: "usState", zip: "usZip", stPh: "e.g. MD", zipPh: "e.g. 21207" },
              { key: "CA", label: "🇨🇦 Canada", st: "caState", zip: "caZip", stPh: "e.g. ON", zipPh: "e.g. M5V 2T6" },
            ] as const
          ).map((row) => (
            <div
              key={row.key}
              className="flex flex-wrap items-end gap-4 border-b border-line pb-4 last:border-0 last:pb-0"
            >
              <div className="w-40 text-body text-ink">{row.label}</div>
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] uppercase tracking-[1.2px] text-text-muted">
                  State / Province
                </span>
                <input
                  className={field}
                  placeholder={row.stPh}
                  value={form[row.st]}
                  onChange={(e) => setForm({ ...form, [row.st]: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] uppercase tracking-[1.2px] text-text-muted">
                  Postal / ZIP
                </span>
                <input
                  className={field}
                  placeholder={row.zipPh}
                  value={form[row.zip]}
                  onChange={(e) => setForm({ ...form, [row.zip]: e.target.value })}
                />
              </label>
            </div>
          ))}
          <div className="flex items-center gap-3">
            <Button type="button" variant="primary" onClick={() => save.mutate()} loading={save.isPending}>
              Save ship-from
            </Button>
            {savedAt ? <span className="text-caption text-success">Saved {savedAt}</span> : null}
          </div>
        </div>
      )}
    </section>
  );
}

function ShippingMarkupCard({
  onError,
  clearError,
}: {
  onError: (e: unknown) => void;
  clearError: () => void;
}) {
  const qc = useQueryClient();
  const markupQ = useQuery({
    queryKey: ["admin-shipping-markup"],
    queryFn: () => api.get<ShippingMarkupMap>("/admin/marketplace/shipping-markup"),
  });

  // Local editable strings — percent as a human number (15 = 15%), flat as $.
  const [form, setForm] = useState<{
    usPct: string;
    usFlat: string;
    caPct: string;
    caFlat: string;
  } | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  // Prime the form once data arrives.
  if (markupQ.data && form === null) {
    setForm({
      usPct: (markupQ.data.US.pctBps / 100).toString(),
      usFlat: (markupQ.data.US.flatCents / 100).toFixed(2),
      caPct: (markupQ.data.CA.pctBps / 100).toString(),
      caFlat: (markupQ.data.CA.flatCents / 100).toFixed(2),
    });
  }

  const save = useMutation({
    mutationFn: () => {
      const f = form!;
      const payload: ShippingMarkupMap = {
        US: {
          pctBps: Math.round(Number(f.usPct || "0") * 100),
          flatCents: Math.round(Number(f.usFlat || "0") * 100),
        },
        CA: {
          pctBps: Math.round(Number(f.caPct || "0") * 100),
          flatCents: Math.round(Number(f.caFlat || "0") * 100),
        },
      };
      return api.put<ShippingMarkupMap>("/admin/marketplace/shipping-markup", payload);
    },
    onMutate: clearError,
    onSuccess: async () => {
      setSavedAt(new Date().toLocaleString());
      await qc.invalidateQueries({ queryKey: ["admin-shipping-markup"] });
    },
    onError,
  });

  const field =
    "h-10 w-28 rounded-sm border border-line-strong bg-white px-3 text-body text-text outline-none focus:border-ink";

  return (
    <section className="rounded-lg border border-line bg-white p-6">
      <h2 className="mb-1 font-mono text-mono-label uppercase tracking-[1.4px] text-text-muted">
        Shipping fee markup
      </h2>
      <p className="mb-4 text-body-sm text-text-muted">
        Added on top of the carrier rate at marketplace &amp; storefront checkout,
        set separately per destination country. A percentage uplift and/or a flat
        add-on. Leave at 0 to charge the carrier rate unchanged.
      </p>

      {markupQ.isLoading || !form ? (
        <div className="font-mono text-mono-label uppercase text-text-muted">Loading…</div>
      ) : (
        <div className="flex flex-col gap-4">
          {(
            [
              { key: "US", label: "🇺🇸 United States", pct: "usPct", flat: "usFlat" },
              { key: "CA", label: "🇨🇦 Canada", pct: "caPct", flat: "caFlat" },
            ] as const
          ).map((row) => (
            <div key={row.key} className="flex flex-wrap items-end gap-4 border-b border-line pb-4 last:border-0 last:pb-0">
              <div className="w-40 text-body text-ink">{row.label}</div>
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] uppercase tracking-[1.2px] text-text-muted">
                  Percent uplift
                </span>
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    className={field}
                    value={form[row.pct]}
                    onChange={(e) => setForm({ ...form, [row.pct]: e.target.value })}
                  />
                  <span className="text-text-muted">%</span>
                </div>
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] uppercase tracking-[1.2px] text-text-muted">
                  Flat add-on
                </span>
                <div className="flex items-center gap-1">
                  <span className="text-text-muted">$</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    className={field}
                    value={form[row.flat]}
                    onChange={(e) => setForm({ ...form, [row.flat]: e.target.value })}
                  />
                </div>
              </label>
            </div>
          ))}

          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="primary"
              onClick={() => save.mutate()}
              loading={save.isPending}
            >
              Save markup
            </Button>
            {savedAt ? (
              <span className="text-caption text-success">Saved {savedAt}</span>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}

function MarketplaceDiscounts({ onError, clearError }: { onError: (e: unknown) => void; clearError: () => void }) {
  const qc = useQueryClient();
  const codes = useQuery({
    queryKey: ["admin-marketplace-discounts"],
    queryFn: () => api.get<MarketplaceCode[]>("/admin/marketplace/discounts"),
  });
  const [code, setCode] = useState("");
  const [type, setType] = useState<"PERCENT" | "FIXED">("PERCENT");
  const [value, setValue] = useState("");
  const [vendorIds, setVendorIds] = useState("");

  const create = useMutation({
    mutationFn: () =>
      api.post("/admin/marketplace/discounts", {
        code: code.trim().toUpperCase(),
        discountType: type,
        valueBps: type === "PERCENT" ? Math.round(Number(value) * 100) : undefined,
        valueCents: type === "FIXED" ? Math.round(Number(value) * 100) : undefined,
        vendorIds: vendorIds.trim()
          ? vendorIds.split(",").map((v) => v.trim()).filter(Boolean)
          : undefined,
      }),
    onSuccess: () => {
      setCode(""); setValue(""); setVendorIds("");
      void qc.invalidateQueries({ queryKey: ["admin-marketplace-discounts"] });
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/marketplace/discounts/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-marketplace-discounts"] }),
    onError,
  });

  return (
    <section className="rounded-lg border border-line bg-white p-6">
      <h2 className="mb-4 font-mono text-mono-label uppercase tracking-[1.4px] text-text-muted">
        Marketplace discount codes
      </h2>
      <div className="flex flex-wrap items-end gap-2">
        <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="BLKFRI" className="w-32" />
        <select value={type} onChange={(e) => setType(e.target.value as "PERCENT" | "FIXED")}
          className="rounded-md border border-line-strong bg-white px-3 py-2 text-body-sm">
          <option value="PERCENT">% off</option>
          <option value="FIXED">$ off</option>
        </select>
        <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder={type === "PERCENT" ? "10" : "5.00"} className="w-24" />
        <Input value={vendorIds} onChange={(e) => setVendorIds(e.target.value)} placeholder="vendor ids (blank = all)" className="w-64" />
        <Button variant="primary" loading={create.isPending} onClick={() => { clearError(); create.mutate(); }}>Create</Button>
      </div>
      <div className="mt-4 flex flex-col gap-2">
        {(codes.data ?? []).map((c) => (
          <div key={c.id} className="flex items-center justify-between rounded-md border border-line px-3 py-2 text-body-sm">
            <span className="font-mono font-medium text-ink">{c.code}</span>
            <span className="text-text-muted">
              {c.discount_type === "PERCENT" ? `${(c.value_bps ?? 0) / 100}%` : usd(c.value_cents ?? 0)}
              {" · "}{c.vendor_ids.length === 0 ? "all vendors" : `${c.vendor_ids.length} vendor(s)`}
              {" · "}{c.redemption_count} used
            </span>
            <button type="button" onClick={() => remove.mutate(c.id)}
              className={`text-[12px] ${c.active ? "text-error hover:underline" : "text-text-subtle"}`}>
              {c.active ? "Deactivate" : "Inactive"}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

function ReservationSweep({ onError, clearError }: { onError: (e: unknown) => void; clearError: () => void }) {
  const [released, setReleased] = useState<number | null>(null);
  const sweep = useMutation({
    mutationFn: () => api.post<{ released: number }>("/admin/storefront/orders/reservations/sweep", {}),
    onSuccess: (r) => setReleased(r.released),
    onError,
  });
  return (
    <section className="rounded-lg border border-line bg-white p-6">
      <h2 className="mb-2 font-mono text-mono-label uppercase tracking-[1.4px] text-text-muted">
        Inventory reservations
      </h2>
      <p className="mb-4 max-w-2xl text-body-sm text-text-muted">
        Checkout holds a product&apos;s stock the moment a buyer reaches the payment step. If they don&apos;t pay, that
        stock is released automatically within a few minutes — but you can free it now. Use this if a product has
        disappeared from the storefront after abandoned or test checkouts (its available stock hit zero because units
        are still reserved).
      </p>
      <div className="flex items-center gap-3">
        <Button variant="outline" loading={sweep.isPending} onClick={() => { clearError(); setReleased(null); sweep.mutate(); }}>
          Release abandoned-cart stock
        </Button>
        {released != null ? (
          <span role="status" className="text-body-sm text-emerald-600">
            {released === 0 ? "Nothing to release — no abandoned checkouts." : `Released ${released} abandoned checkout${released === 1 ? "" : "s"}.`}
          </span>
        ) : null}
      </div>
    </section>
  );
}

interface ReturnRequest {
  id: string;
  reference: string;
  status: string;
  reason: string;
  order_reference: string;
  buyer_email: string;
  total_cents: number;
  /** Net refund = merchandise − Flutterwave fee (what the vendor received). */
  net_refund_cents: number;
  business_name: string;
  return_tracking_number: string | null;
  received_at: string | null;
  created_at: string;
}

function ReturnsQueue({ onError, clearError }: { onError: (e: unknown) => void; clearError: () => void }) {
  const qc = useQueryClient();
  const returns = useQuery({
    queryKey: ["admin-storefront-returns"],
    queryFn: () => api.get<ReturnRequest[]>("/admin/storefront/returns?status=REQUESTED"),
  });
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["admin-storefront-returns"] });
    void qc.invalidateQueries({ queryKey: ["admin-storefront-orders"] });
  };
  const approve = useMutation({
    mutationFn: (id: string) => api.post(`/admin/storefront/returns/${id}/approve`, {}),
    onSuccess: invalidate,
    onError,
  });
  const reject = useMutation({
    mutationFn: (v: { id: string; note: string }) =>
      api.post(`/admin/storefront/returns/${v.id}/reject`, { note: v.note }),
    onSuccess: invalidate,
    onError,
  });
  const received = useMutation({
    mutationFn: (id: string) => api.post(`/admin/storefront/returns/${id}/received`, {}),
    onSuccess: invalidate,
    onError,
  });
  const [pendingApprove, setPendingApprove] = useState<ReturnRequest | null>(null);
  const [pendingDecline, setPendingDecline] = useState<ReturnRequest | null>(null);
  const [q, setQ] = useState("");
  const all = returns.data ?? [];
  const filtered = all.filter((r) =>
    rowMatches(q, r.reference, r.order_reference, r.business_name, r.buyer_email, r.reason, r.return_tracking_number),
  );

  return (
    <section className="rounded-lg border border-line bg-white p-6">
      <h2 className="mb-4 font-mono text-mono-label uppercase tracking-[1.4px] text-text-muted">
        Return requests
      </h2>
      {returns.isLoading ? (
        <div className="py-8 text-center font-mono text-mono-label text-text-subtle">Loading…</div>
      ) : all.length === 0 ? (
        <div className="py-8 text-center text-body-sm text-text-muted">No open return requests.</div>
      ) : (
        <>
        <RowFilter value={q} onChange={setQ} placeholder="Filter by order, store, buyer…" count={filtered.length} />
        {filtered.length === 0 ? (
          <div className="py-8 text-center text-body-sm text-text-muted">No return requests match “{q}”.</div>
        ) : (
        <div className="flex flex-col gap-2">
          {filtered.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line px-3 py-3 text-body-sm">
              <div className="min-w-0">
                <div className="font-mono font-medium text-ink">
                  {r.reference} · {r.order_reference}
                </div>
                <div className="text-text-muted">
                  {r.business_name} · {r.buyer_email} · paid {usd(r.total_cents)} · refund {usd(r.net_refund_cents)}
                </div>
                <div className="mt-1 text-text-2">“{r.reason}”</div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-text-subtle">
                  <span>Return tracking: <span className="font-mono text-ink">{r.return_tracking_number ?? "—"}</span></span>
                  {r.received_at ? (
                    <StatusPill tone="success">Parcel received</StatusPill>
                  ) : (
                    <StatusPill tone="warning">Awaiting parcel</StatusPill>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {!r.received_at ? (
                  <button
                    type="button"
                    disabled={received.isPending}
                    onClick={() => { clearError(); received.mutate(r.id); }}
                    className="rounded-md border border-line-strong px-3 py-1.5 text-[12px] font-medium text-ink hover:border-ink disabled:opacity-50"
                  >
                    Mark received
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={approve.isPending}
                  onClick={() => { clearError(); setPendingApprove(r); }}
                  className="rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-white hover:bg-ink-elev disabled:opacity-50"
                >
                  Approve + refund
                </button>
                <button
                  type="button"
                  disabled={reject.isPending}
                  onClick={() => { clearError(); setPendingDecline(r); }}
                  className="rounded-md border border-line-strong px-3 py-1.5 text-[12px] font-medium text-text-muted hover:border-ink"
                >
                  Decline
                </button>
              </div>
            </div>
          ))}
        </div>
        )}
        </>
      )}

      <ConfirmDialog
        open={pendingApprove !== null}
        title={`Approve return ${pendingApprove?.reference ?? ""}?`}
        description={
          pendingApprove
            ? pendingApprove.received_at
              ? `This refunds ${usd(pendingApprove.net_refund_cents)} to the buyer (merchandise less the Flutterwave fee; shipping isn't refundable).`
              : `The parcel isn't marked received yet. This will still refund ${usd(pendingApprove.net_refund_cents)} to the buyer (net of the Flutterwave fee; shipping isn't refundable).`
            : undefined
        }
        confirmLabel="Approve + refund"
        tone={pendingApprove?.received_at ? "primary" : "amber"}
        confirming={approve.isPending}
        onCancel={() => setPendingApprove(null)}
        onConfirm={() => {
          if (!pendingApprove) return;
          approve.mutate(pendingApprove.id, { onSettled: () => setPendingApprove(null) });
        }}
      />
      <PromptDialog
        open={pendingDecline !== null}
        title={`Decline return ${pendingDecline?.reference ?? ""}`}
        description="Add a reason for the buyer (optional)."
        placeholder="e.g. Outside the return window"
        confirmLabel="Decline return"
        tone="danger"
        multiline
        confirming={reject.isPending}
        onCancel={() => setPendingDecline(null)}
        onConfirm={(note) => {
          if (!pendingDecline) return;
          reject.mutate({ id: pendingDecline.id, note }, { onSettled: () => setPendingDecline(null) });
        }}
      />
    </section>
  );
}

function FailedPayouts({ onError, clearError }: { onError: (e: unknown) => void; clearError: () => void }) {
  const qc = useQueryClient();
  const rows = useQuery({
    queryKey: ["admin-failed-payouts"],
    queryFn: () => api.get<AdminFailedPayout[]>("/admin/storefront/orders/payouts/failed"),
  });
  const retry = useMutation({
    mutationFn: (reference: string) =>
      api.post(`/admin/storefront/orders/${encodeURIComponent(reference)}/payout/retry`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-failed-payouts"] }),
    onError,
  });
  const data = rows.data ?? [];
  const [q, setQ] = useState("");
  const filtered = data.filter((p) => rowMatches(q, p.reference, p.business_name, p.processor));
  return (
    <section className="rounded-lg border border-line bg-white p-6">
      <h2 className="mb-4 font-mono text-mono-label uppercase tracking-[1.4px] text-text-muted">
        Failed vendor payouts
      </h2>
      {rows.isLoading ? (
        <div className="py-8 text-center font-mono text-mono-label text-text-subtle">Loading…</div>
      ) : data.length === 0 ? (
        <div className="py-8 text-center text-body-sm text-text-muted">No failed payouts.</div>
      ) : (
        <>
        <RowFilter value={q} onChange={setQ} placeholder="Filter by order, store, processor…" count={filtered.length} />
        {filtered.length === 0 ? (
          <div className="py-8 text-center text-body-sm text-text-muted">No payouts match “{q}”.</div>
        ) : (
        <div className="flex flex-col gap-2">
          {filtered.map((p) => (
            <div key={p.reference} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line px-3 py-3 text-body-sm">
              <div className="min-w-0">
                <div className="font-mono font-medium text-ink">{p.reference}</div>
                <div className="text-text-muted">
                  {p.business_name} · {p.processor} · payout {usd(p.total_cents - p.platform_fee_cents)}
                </div>
              </div>
              <button
                type="button"
                disabled={retry.isPending}
                onClick={() => { clearError(); retry.mutate(p.reference); }}
                className="rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-white hover:bg-ink-elev disabled:opacity-50"
              >
                Retry payout
              </button>
            </div>
          ))}
        </div>
        )}
        </>
      )}
    </section>
  );
}

function StorefrontOrders() {
  const qc = useQueryClient();
  const orders = useQuery({
    queryKey: ["admin-storefront-orders"],
    queryFn: () => api.get<AdminStorefrontOrder[]>("/admin/storefront/orders"),
  });
  const refund = useMutation({
    mutationFn: (reference: string) =>
      api.post(`/admin/storefront/orders/${encodeURIComponent(reference)}/refund`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-storefront-orders"] }),
  });
  const release = useMutation({
    mutationFn: (reference: string) =>
      api.post(`/admin/storefront/orders/${encodeURIComponent(reference)}/payout/release`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-storefront-orders"] }),
  });
  const [pendingRelease, setPendingRelease] = useState<AdminStorefrontOrder | null>(null);
  const [pendingRefund, setPendingRefund] = useState<AdminStorefrontOrder | null>(null);
  const [q, setQ] = useState("");
  const REFUNDABLE = new Set(["PAID", "FULFILLING", "SHIPPED", "DELIVERED"]);
  const allOrders = orders.data ?? [];
  const filtered = allOrders.filter((o) =>
    rowMatches(q, o.reference, o.business_name, o.buyer_email, o.status, o.tracking_number),
  );
  return (
    <section className="rounded-lg border border-line bg-white p-6">
      <h2 className="mb-4 font-mono text-mono-label uppercase tracking-[1.4px] text-text-muted">
        Storefront orders
      </h2>
      {orders.isLoading ? (
        <div className="py-8 text-center font-mono text-mono-label text-text-subtle">Loading…</div>
      ) : allOrders.length === 0 ? (
        <div className="py-8 text-center text-body-sm text-text-muted">No storefront orders yet.</div>
      ) : (
        <>
        <RowFilter value={q} onChange={setQ} placeholder="Filter by order, vendor, buyer, status…" count={filtered.length} />
        {filtered.length === 0 ? (
          <div className="py-8 text-center text-body-sm text-text-muted">No orders match “{q}”.</div>
        ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-body-sm">
            <thead>
              <tr className="border-b border-line text-left font-mono text-[11px] uppercase tracking-[1.2px] text-text-subtle">
                <th className="px-3 py-2">Order</th><th className="px-3 py-2">Vendor</th>
                <th className="px-3 py-2">Buyer</th><th className="px-3 py-2">Paid</th>
                <th className="px-3 py-2">Speed</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Payout</th><th className="px-3 py-2">Tracking</th><th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((o) => (
                <tr key={o.reference} className="border-b border-line last:border-0">
                  <td className="px-3 py-2 font-mono font-medium text-ink">{o.reference}</td>
                  <td className="px-3 py-2 text-text-muted">{o.business_name}</td>
                  <td className="px-3 py-2 text-text-muted">{o.buyer_email}</td>
                  <td className="px-3 py-2 align-top">
                    <div className="font-medium text-ink">{usd(o.total_cents)}</div>
                    <div className="mt-1 space-y-0.5 text-[11px] leading-tight text-text-muted">
                      <div>Items: {usd(o.product_subtotal_cents)}</div>
                      {o.discount_cents > 0 ? (
                        <div className="text-ink">
                          Discount{o.discount_code ? ` (${o.discount_code})` : ""}: −{usd(o.discount_cents)}
                        </div>
                      ) : null}
                      <div>Shipping: {usd(o.shipping_cents)}</div>
                      {o.tax_cents > 0 ? <div>Tax: {usd(o.tax_cents)}</div> : null}
                    </div>
                  </td>
                  <td className="px-3 py-2 align-top text-text-muted">{o.shipping_speed}</td>
                  <td className="px-3 py-2">
                    <StatusPill tone={o.status === "SHIPPED" || o.status === "DELIVERED" ? "success" : "info"}>
                      {o.status.replace(/_/g, " ")}
                    </StatusPill>
                  </td>
                  <td className="px-3 py-2">
                    {o.payout_status === "HELD" ? (
                      <StatusPill tone="warning">
                        Held{o.payout_release_at ? ` · ${new Date(o.payout_release_at).toLocaleDateString()}` : ""}
                      </StatusPill>
                    ) : o.payout_status === "PAID" ? (
                      <StatusPill tone="success">Paid</StatusPill>
                    ) : o.payout_status === "CANCELLED" ? (
                      <StatusPill tone="neutral">Cancelled</StatusPill>
                    ) : o.payout_status === "FAILED" ? (
                      <StatusPill tone="error">Failed</StatusPill>
                    ) : (
                      <span className="text-[12px] text-text-subtle">{o.payout_status.toLowerCase()}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-[12px] text-text-muted">{o.tracking_number ?? "—"}</td>
                  <td className="px-3 py-2 text-right">
                    <div className="flex items-center justify-end gap-3">
                      {o.payout_status === "HELD" ? (
                        <button
                          type="button"
                          disabled={release.isPending}
                          onClick={() => setPendingRelease(o)}
                          className="text-[12px] font-medium text-amber hover:underline disabled:opacity-50"
                        >
                          Release payout
                        </button>
                      ) : null}
                      {REFUNDABLE.has(o.status) ? (
                        <button
                          type="button"
                          disabled={refund.isPending}
                          onClick={() => setPendingRefund(o)}
                          className="text-[12px] font-medium text-error hover:underline disabled:opacity-50"
                        >
                          Refund
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
        </>
      )}

      <ConfirmDialog
        open={pendingRelease !== null}
        title={`Release held payout for ${pendingRelease?.reference ?? ""}?`}
        description="This pays the vendor their share now, before the return window closes."
        confirmLabel="Release payout"
        tone="amber"
        confirming={release.isPending}
        onCancel={() => setPendingRelease(null)}
        onConfirm={() => {
          if (!pendingRelease) return;
          release.mutate(pendingRelease.reference, { onSettled: () => setPendingRelease(null) });
        }}
      />
      <ConfirmDialog
        open={pendingRefund !== null}
        title={`Refund order ${pendingRefund?.reference ?? ""}?`}
        description={pendingRefund ? `This refunds ${usd(pendingRefund.total_cents)} in full to the buyer.` : undefined}
        confirmLabel="Refund order"
        tone="danger"
        confirming={refund.isPending}
        onCancel={() => setPendingRefund(null)}
        onConfirm={() => {
          if (!pendingRefund) return;
          refund.mutate(pendingRefund.reference, { onSettled: () => setPendingRefund(null) });
        }}
      />
    </section>
  );
}

interface FlutterwaveHealth {
  keyPresent: boolean;
  keyMode: "LIVE" | "TEST" | "UNKNOWN";
  keyAuthenticates: boolean;
  webhookHashSet: boolean;
  detail: string | null;
}

/**
 * One-click Flutterwave connection check — confirms the live credentials are
 * wired correctly before relying on real payments. Read-only; moves no money.
 */
function FlutterwaveHealthCard() {
  const [result, setResult] = useState<FlutterwaveHealth | null>(null);
  const check = useMutation({
    mutationFn: () => api.get<FlutterwaveHealth>("/admin/payments/flutterwave/health"),
    onSuccess: (d) => setResult(d),
    onError: () =>
      setResult({
        keyPresent: false,
        keyMode: "UNKNOWN",
        keyAuthenticates: false,
        webhookHashSet: false,
        detail: "Couldn't reach the check endpoint.",
      }),
  });

  const Row = ({ ok, label, note }: { ok: boolean; label: string; note?: string }) => (
    <div className="flex items-center gap-2 text-body-sm">
      <span
        className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[12px] font-bold ${
          ok ? "bg-success/15 text-success" : "bg-error/15 text-error"
        }`}
      >
        {ok ? "✓" : "✕"}
      </span>
      <span className="text-ink">{label}</span>
      {note ? <span className="text-text-muted">— {note}</span> : null}
    </div>
  );

  return (
    <section className="rounded-md border border-line bg-white p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-h3 font-semibold text-ink">Flutterwave connection</h2>
          <p className="mt-1 text-body-sm text-text-muted">
            Verify the live payment credentials are wired correctly. Read-only — moves no money.
          </p>
        </div>
        <Button variant="primary" loading={check.isPending} onClick={() => check.mutate()}>
          Check connection
        </Button>
      </div>

      {result ? (
        <div className="mt-5 flex flex-col gap-2">
          <Row ok={result.keyPresent} label="Secret key configured" />
          <Row
            ok={result.keyMode === "LIVE"}
            label={`Key mode: ${result.keyMode}`}
            note={result.keyMode === "TEST" ? "still on the TEST key — swap to live" : undefined}
          />
          <Row
            ok={result.keyAuthenticates}
            label="Key authenticates with Flutterwave"
            note={!result.keyAuthenticates && result.detail ? result.detail : undefined}
          />
          <Row
            ok={result.webhookHashSet}
            label="Webhook secret hash set"
            note={
              result.webhookHashSet
                ? undefined
                : "blank — payments will NOT confirm until this is set"
            }
          />
          {result.keyMode === "LIVE" && result.keyAuthenticates && result.webhookHashSet ? (
            <p className="mt-2 text-body-sm font-medium text-success">
              All good — Flutterwave is live and connected.
            </p>
          ) : (
            <p className="mt-2 text-body-sm text-text-muted">
              Fix the ✕ items above, then run the check again.
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}
