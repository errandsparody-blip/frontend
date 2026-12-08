"use client";

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";

import {
  FilterBar,
  FilterDateRange,
  FilterSelect,
  type FilterOption,
} from "@/components/admin/filters";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { PageSizeSelect, Pagination, useCursorPagination } from "@/components/ui/pagination";
import { StatusPill } from "@/components/ui/status-pill";
import { DataTable, TBody, THead, Th, TR, Td } from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

interface AdminOrderRow {
  id: string;
  orderNumber: number;
  status:
    | "ON_HOLD"
    | "ALLOCATED"
    | "LABEL_PURCHASED"
    | "PICKING"
    | "PACKED"
    | "SHIPPED"
    | "IN_TRANSIT"
    | "DELIVERED"
    | "HANDED_OFF"
    | "EXCEPTION"
    | "CANCELLED"
    | "RETURNED";
  externalReference: string | null;
  recipientName: string;
  shipCity: string;
  shipState: string;
  carrierService: string | null;
  trackingNumber: string | null;
  totalChargedCents: number;
  allocatedAt: string | null;
  vendor: { id: string; businessName: string; country: string };
  lines: Array<{ id: string; quantity: number; productName: string }>;
  /**
   * `PLATFORM_SHIP` is a USA Errands-bought carrier
   * label; `VENDOR_CARRIER` is the vendor's own label / carrier hand-off.
   * Older orders pre-migration default to `PLATFORM_SHIP` (server-side
   * default), so this field is always present on the wire.
   */
  fulfillmentMode: "PLATFORM_SHIP" | "VENDOR_CARRIER";
  vendorCarrierName: string | null;
  vendorTrackingNumber: string | null;
  // storefront-integration provenance + hold lifecycle.
  // source = "API" for orders pushed from a vendor's website; holdReason is
  // set only while status = ON_HOLD.
  source: "MANUAL" | "API";
  holdReason: string | null;
  // For ON_HOLD storefront orders: the items the order is waiting on, with
  // current stock. `short` = not enough on hand (or unmapped) — these are what
  // the operator needs to restock/fix. Empty for non-held orders.
  heldItems?: Array<{
    name: string;
    quantity: number;
    available: number | null;
    mapped: boolean;
    short: boolean;
  }>;
  // pending vendor cancellation request flag.
  cancelRequestedAt: string | null;
  cancelRequestResolvedAt: string | null;
  createdAt: string;
}

// Tabs the operator sees, in workflow order. Queue = work in front of you;
// the post-packed statuses are for "where did my order go?" lookups and
// audit trails. "All" omits the filter entirely (`view=all` on the API).
const QUEUE_STATUSES = ["ALLOCATED", "LABEL_PURCHASED", "PICKING", "PACKED"] as const;
const POST_QUEUE_STATUSES = [
  "SHIPPED",
  "IN_TRANSIT",
  "DELIVERED",
  // terminal status for VENDOR_CARRIER orders. Slotted
  // next to DELIVERED in the filter row so operators looking up
  // completed orders find both branches in the same place.
  "HANDED_OFF",
  "EXCEPTION",
  "CANCELLED",
  "RETURNED",
] as const;

const TONE: Record<AdminOrderRow["status"], "info" | "success" | "warning" | "error" | "neutral"> = {
  ON_HOLD: "warning",
  ALLOCATED: "info",
  LABEL_PURCHASED: "info",
  PICKING: "warning",
  PACKED: "warning",
  SHIPPED: "info",
  IN_TRANSIT: "info",
  DELIVERED: "success",
  // terminal success state for VENDOR_CARRIER orders.
  // We don't observe carrier delivery (no Shippo webhook), so "handed
  // off" is as good as it gets — treated as a success outcome.
  HANDED_OFF: "success",
  EXCEPTION: "error",
  CANCELLED: "error",
  RETURNED: "warning",
};

function formatCents(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

// Tab values: "queue" (default), "all", or any specific status.
type TabValue =
  | "queue"
  | "all"
  | "ON_HOLD"
  | (typeof QUEUE_STATUSES)[number]
  | (typeof POST_QUEUE_STATUSES)[number];

const ORDER_STATUS_OPTIONS: FilterOption[] = [
  { value: "queue", label: "Queue (active)" },
  // storefront orders parked awaiting a fix (funds / mapping).
  { value: "ON_HOLD", label: "Held (storefront)" },
  ...QUEUE_STATUSES.map((s) => ({ value: s, label: s.replace(/_/g, " ") })),
  ...POST_QUEUE_STATUSES.map((s) => ({ value: s, label: s.replace(/_/g, " ") })),
  { value: "all", label: "All" },
];

// Human-readable hold reasons for the operator queue.
const HOLD_REASON_LABEL: Record<string, string> = {
  INSUFFICIENT_FUNDS: "Low wallet — will auto-release on top-up",
  UNMAPPED_SKU: "Unmatched SKU — fix the product code",
  INSUFFICIENT_STOCK: "Not enough stock on hand",
  ADDRESS_INVALID: "Address couldn't be verified",
};

export default function AdminOrdersQueuePage() {
  // Default to "all" so the newest orders (any status, newest-first) show
  // immediately — admins shouldn't have to switch off the active-queue
  // filter just to see the latest order. "Queue (active)" stays available.
  const [tab, setTab] = useState<TabValue>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  // USA + Canada: SUPER_ADMIN-only country focus (operational admins are
  // already scoped to their own country).
  const { user } = useAuth();
  const isSuper = user?.role === "SUPER_ADMIN";
  const [country, setCountry] = useState<"" | "US" | "CA">("");
  // Dec task #8 — search by order number / external ref. Dec task #7 — vendor filter.
  const [search, setSearch] = useState("");
  const [searchDraft, setSearchDraft] = useState("");
  const [vendorId, setVendorId] = useState("");

  const page = useCursorPagination();
  // `reset` is a stable useCallback, so depending on it (rather than the whole
  // `page` object, which is recreated each render) keeps the effect from
  // looping. Any filter change invalidates the cursor stack — jump back to
  // page 1 so we never send a cursor that belongs to a different result set.
  const { reset: resetPage } = page;
  useEffect(() => {
    resetPage();
  }, [tab, from, to, country, search, vendorId, resetPage]);

  const params = new URLSearchParams();
  params.set("limit", String(page.pageSize));
  if (tab === "all") {
    params.set("view", "all");
  } else if (tab !== "queue") {
    params.set("status", tab);
  }
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (isSuper && country) params.set("country", country);
  if (search) params.set("search", search);
  if (vendorId) params.set("vendorId", vendorId);
  if (page.cursor) params.set("cursor", page.cursor);

  const qc = useQueryClient();
  const toast = useToast();

  // Vendor list for the "by vendor" filter (Dec task #7).
  const vendorsQ = useQuery({
    queryKey: ["admin", "vendors", "filter-list"],
    // Best-effort: warehouse-operator roles may lack admin.vendors.read, in which
    // case the dropdown simply doesn't render — the orders list is unaffected.
    queryFn: () =>
      api.get<{ items: Array<{ id: string; businessName: string }> }>("/admin/vendors?limit=100"),
    retry: false,
  });

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ["admin", "orders", { tab, from, to, country, search, vendorId, cursor: page.cursor, pageSize: page.pageSize }],
    queryFn: () =>
      api.get<{ items: AdminOrderRow[]; nextCursor: string | null }>(
        `/admin/orders?${params.toString()}`,
      ),
    // Keep the current page on screen while the next one loads, so the table
    // doesn't flash empty between pages.
    placeholderData: keepPreviousData,
  });

  // Live count of orders currently on hold (all dates), so the On-hold quick
  // filter always shows how many are waiting — held orders used to be easy to
  // miss. Country-scoped server-side; we pass the super-admin's country focus
  // so the badge matches what the list will show. Refreshes on an interval and
  // whenever an order is released.
  const holdCountsQ = useQuery({
    queryKey: ["admin", "orders", "status-counts", { country: isSuper ? country : "" }],
    queryFn: () =>
      api.get<{ byStatus: Record<string, number>; total: number }>(
        `/admin/orders/status-counts${isSuper && country ? `?country=${country}` : ""}`,
      ),
    refetchInterval: 60_000,
  });
  const holdCount = holdCountsQ.data?.byStatus?.ON_HOLD ?? 0;

  // retry allocation on a held storefront order after the
  // blocker is resolved (funds added, SKU received, address fixed).
  const releaseMut = useMutation({
    mutationFn: (id: string) =>
      api.post<{ released: boolean; status: string; holdReason: string | null }>(
        `/admin/orders/${id}/release`,
      ),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: ["admin", "orders"] });
      // Refresh the On-hold badge count too.
      await qc.invalidateQueries({ queryKey: ["admin", "orders", "status-counts"] });
      toast.show({
        title: res.released
          ? "Order released into fulfillment."
          : `Still held: ${HOLD_REASON_LABEL[res.holdReason ?? ""] ?? res.holdReason ?? "unresolved"}`,
        severity: res.released ? "success" : "warning",
      });
    },
    onError: () => toast.show({ title: "Couldn't release the order.", severity: "error" }),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="  Fulfillment"
        title="Order queue"
        description="Buy labels, pick, pack, and ship. Each transition is captured in the order's append-only timeline."
      />

      {/* Quick filters. The On-hold button is always visible with a live count
          so stock/SKU holds can't sit unnoticed — one click jumps straight to
          them. Highlighted amber whenever anything is held. */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setTab("ON_HOLD")}
          className={`inline-flex items-center gap-2 rounded-sm border px-3 py-1.5 font-mono text-[11px] uppercase tracking-[1.2px] transition-colors ${
            tab === "ON_HOLD"
              ? "border-amber bg-amber text-ink"
              : holdCount > 0
                ? "border-amber bg-amber/15 text-amber hover:bg-amber/25"
                : "border-line-strong text-text-muted hover:border-ink hover:text-ink"
          }`}
        >
          On hold
          <span
            className={`inline-flex min-w-[1.25rem] items-center justify-center rounded-sm px-1.5 py-0.5 text-[11px] font-semibold ${
              tab === "ON_HOLD"
                ? "bg-ink/10 text-ink"
                : holdCount > 0
                  ? "bg-amber text-ink"
                  : "bg-ink/5 text-text-muted"
            }`}
          >
            {holdCount}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setTab("queue")}
          className={`rounded-sm border px-3 py-1.5 font-mono text-[11px] uppercase tracking-[1.2px] transition-colors ${
            tab === "queue"
              ? "border-ink bg-ink text-text-inv"
              : "border-line-strong text-text-muted hover:border-ink hover:text-ink"
          }`}
        >
          Queue
        </button>
        <button
          type="button"
          onClick={() => setTab("all")}
          className={`rounded-sm border px-3 py-1.5 font-mono text-[11px] uppercase tracking-[1.2px] transition-colors ${
            tab === "all"
              ? "border-ink bg-ink text-text-inv"
              : "border-line-strong text-text-muted hover:border-ink hover:text-ink"
          }`}
        >
          All
        </button>
      </div>

      {/* Dec task #8 — search by order number / external reference. */}
      <form
        className="flex w-full max-w-md gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(searchDraft.trim());
        }}
      >
        <Input
          type="search"
          placeholder="Search order # (e.g. 1332) or reference"
          value={searchDraft}
          onChange={(e) => setSearchDraft(e.target.value)}
          className="h-11 flex-1"
        />
        <Button type="submit" variant="outline">
          Search
        </Button>
        {search ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setSearch("");
              setSearchDraft("");
            }}
          >
            Clear
          </Button>
        ) : null}
      </form>

      <FilterBar
        gridClassName={isSuper ? "md:grid-cols-[160px_220px_220px_200px_200px]" : "md:grid-cols-[220px_220px_200px_200px]"}
        onClear={() => {
          setTab("queue");
          setFrom("");
          setTo("");
          setCountry("");
          setVendorId("");
        }}
        canClear={tab !== "queue" || from !== "" || to !== "" || country !== "" || vendorId !== ""}
      >
        {isSuper ? (
          <FilterSelect
            label="Country"
            value={country}
            onChange={(v) => setCountry(v as "" | "US" | "CA")}
            options={[
              { value: "", label: "USA & Canada" },
              { value: "US", label: "USA" },
              { value: "CA", label: "Canada" },
            ]}
          />
        ) : null}
        {/* Dec task #7 — filter by vendor (dropdown only when the list loads). */}
        <FilterSelect
          label="Vendor"
          value={vendorId}
          onChange={(v) => setVendorId(v)}
          options={[
            { value: "", label: "All vendors" },
            ...(vendorsQ.data?.items ?? []).map((v) => ({ value: v.id, label: v.businessName })),
          ]}
        />
        <FilterSelect
          label="Status"
          value={tab}
          onChange={(v) => setTab(v as TabValue)}
          options={ORDER_STATUS_OPTIONS}
        />
        <FilterDateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />
      </FilterBar>

      <div className="flex justify-end">
        <PageSizeSelect value={page.pageSize} onChange={page.setPageSize} />
      </div>

      {isLoading ? (
        <div className="font-mono text-mono-label uppercase text-text-muted">Loading…</div>
      ) : error ? (
        <div className="rounded-md border-l-4 border-error bg-error/10 px-5 py-4 text-body-sm text-error">
          {(error as { message?: string }).message ?? "Failed to load orders."}
        </div>
      ) : !data || data.items.length === 0 ? (
        <EmptyState title="Queue is empty" description="No orders are waiting on you right now." />
      ) : (
        <DataTable>
          <THead>
            <Th>Order</Th>
            <Th>Date</Th>
            <Th>Vendor</Th>
            <Th>Recipient</Th>
            <Th>Status</Th>
            <Th>Carrier</Th>
            <Th align="right">Lines</Th>
            <Th align="right">Charged</Th>
            <Th align="right">Action</Th>
          </THead>
          <TBody>
            {data.items.map((o) => (
              <TR key={o.id}>
                <Td mono strong>
                  #{o.orderNumber}
                  {o.externalReference ? (
                    <div className="font-mono text-caption font-normal text-text-muted">
                      {o.externalReference}
                    </div>
                  ) : null}
                </Td>
                <Td className="whitespace-nowrap text-text-muted">{formatDate(o.createdAt)}</Td>
                <Td strong>{o.vendor.businessName}</Td>
                <Td>
                  {o.recipientName}{" "}
                  <span className="text-text-muted">
                    · {o.shipCity}, {o.shipState}
                  </span>
                </Td>
                <Td>
                  <StatusPill tone={TONE[o.status]}>{o.status.replace(/_/g, " ")}</StatusPill>
                  {o.cancelRequestedAt && !o.cancelRequestResolvedAt ? (
                    <span className="ml-2 inline-block rounded-sm border border-amber/60 bg-amber/15 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[1px] text-amber">
                      Cancel requested
                    </span>
                  ) : null}
                  {o.source === "API" && o.status !== "ON_HOLD" ? (
                    <div className="mt-1 font-mono text-[10px] uppercase tracking-[1.1px] text-text-muted">
                      Storefront
                    </div>
                  ) : null}
                  {o.status === "ON_HOLD" && o.holdReason ? (
                    <div className="mt-1 max-w-[180px] text-caption text-amber">
                      {HOLD_REASON_LABEL[o.holdReason] ?? o.holdReason}
                    </div>
                  ) : null}
                  {o.status === "ON_HOLD" && o.heldItems && o.heldItems.length > 0 ? (
                    <ul className="mt-1 max-w-[240px] space-y-0.5">
                      {o.heldItems.map((it, i) => (
                        <li
                          key={i}
                          className={`text-caption ${it.short ? "font-medium text-error" : "text-text-muted"}`}
                        >
                          {it.short ? "⚠ " : ""}
                          {it.name} ×{it.quantity}
                          {it.mapped
                            ? it.short
                              ? ` — ${it.available ?? 0} in stock`
                              : ""
                            : " — unmatched code"}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </Td>
                <Td mono className="text-text-muted">
                  {o.fulfillmentMode === "VENDOR_CARRIER" ? (
                    <div className="flex flex-col gap-0.5">
                      {/* Migration 0037 — make the branch unmistakable in the
                          operator queue. We render the vendor's carrier name
                          if they typed one, but ALWAYS prefix with the badge
                          so it's never confused with a USA Errands-bought
                          label. */}
                      <span className="inline-flex w-fit items-center rounded-sm border border-amber/30 bg-amber/10 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[1.1px] text-amber">
                        Fulfillment only
                      </span>
                      <span>
                        {o.vendorCarrierName?.trim() ||
                          o.carrierService ||
                          "Vendor label"}
                      </span>
                    </div>
                  ) : (
                    (o.carrierService ?? "—")
                  )}
                </Td>
                <Td num>{o.lines.length}</Td>
                <Td num strong>
                  {formatCents(o.totalChargedCents)}
                </Td>
                <Td align="right">
                  <div className="flex items-center justify-end gap-3">
                    {o.status === "ON_HOLD" ? (
                      <Button
                        variant="outline"
                        size="sm"
                        loading={releaseMut.isPending && releaseMut.variables === o.id}
                        onClick={() => releaseMut.mutate(o.id)}
                      >
                        Release
                      </Button>
                    ) : null}
                    <Link
                      href={`/admin/orders/${o.id}`}
                      className="font-mono text-[11px] uppercase tracking-[1.2px] text-amber hover:text-amber-hi"
                    >
                      Open →
                    </Link>
                  </div>
                </Td>
              </TR>
            ))}
          </TBody>
        </DataTable>
      )}

      {!isLoading && !error && data && data.items.length > 0 ? (
        <Pagination
          page={page.page}
          hasPrev={page.hasPrev}
          hasNext={Boolean(data.nextCursor)}
          loading={isFetching}
          onPrev={page.prev}
          onNext={() => page.next(data.nextCursor)}
        />
      ) : null}
    </div>
  );
}

