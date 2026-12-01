"use client";

/**
 * Admin earnings & settlements (Phases 7 & 8).
 *   - Operational admins: see their settlements and confirm / dispute payment.
 *   - Super Admin: also edit fee percentages, create settlements, and mark paid.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { StatusPill } from "@/components/ui/status-pill";
import { DataTable, TBody, THead, Th, TR, Td } from "@/components/ui/table";
import { api } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

interface Settlement {
  id: string;
  admin_email: string;
  kind: "FULFILLMENT" | "STORAGE";
  period_start: string;
  period_end: string;
  gross_cents: number;
  platform_fee_cents: number;
  processing_fee_cents: number;
  net_cents: number;
  status: "PENDING" | "PAID_AWAITING" | "CONFIRMED" | "DISPUTED";
  receipt_url: string | null;
}
interface AdminUser { id: string; email: string; role: string }
interface BreakdownItem {
  label: string;
  kind: string;
  amountCents: number;
  status: string | null;
  counted: boolean;
  reason: string | null;
}
interface Breakdown {
  items: BreakdownItem[];
  includedCents: number;
  excludedCents: number;
  platformFeeCents: number;
  processingFeeCents: number;
  netPayableCents: number;
  platformBps: number;
  processingBps: number;
  processingMode: "PERCENT" | "FLAT";
  processingFlatCents: number;
}

const money = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const TONE: Record<Settlement["status"], "neutral" | "warning" | "success" | "error"> = {
  PENDING: "neutral", PAID_AWAITING: "warning", CONFIRMED: "success", DISPUTED: "error",
};

export default function EarningsPage(): JSX.Element {
  const { user } = useAuth();
  const qc = useQueryClient();
  const isSuper = user?.role === "SUPER_ADMIN";
  const selectCls = "h-11 w-full rounded-sm border border-line-strong bg-white px-3 font-sans text-body text-text outline-none focus:border-ink";

  const mineQ = useQuery({
    queryKey: ["admin", "earnings", "mine"],
    queryFn: () => api.get<Settlement[]>("/admin/earnings/my-settlements"),
    enabled: !!user,
  });
  const allQ = useQuery({
    queryKey: ["admin", "earnings", "all"],
    queryFn: () => api.get<Settlement[]>("/admin/earnings/settlements"),
    enabled: isSuper,
  });
  const feesQ = useQuery({
    queryKey: ["admin", "earnings", "fees"],
    queryFn: () =>
      api.get<{
        platformBps: number;
        processingBps: number;
        processingMode: "PERCENT" | "FLAT";
        processingFlatCents: number;
      }>("/admin/earnings/fee-settings"),
    enabled: isSuper,
  });
  const adminsQ = useQuery({
    queryKey: ["admin", "users", "all"],
    queryFn: () => api.get<{ items: AdminUser[] }>("/admin/users?limit=100"),
    enabled: isSuper,
  });

  const invalidate = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["admin", "earnings", "mine"] }),
      qc.invalidateQueries({ queryKey: ["admin", "earnings", "all"] }),
    ]);

  const respond = useMutation({
    mutationFn: (v: { id: string; outcome: "CONFIRMED" | "DISPUTED" }) =>
      api.post(`/admin/earnings/settlements/${v.id}/respond`, { outcome: v.outcome }),
    onSuccess: invalidate,
  });

  // Super admin: fee editor
  const [platformPct, setPlatformPct] = useState<string>("");
  const [processingPct, setProcessingPct] = useState<string>("");
  const [processingMode, setProcessingMode] = useState<"PERCENT" | "FLAT">("PERCENT");
  const [processingFlat, setProcessingFlat] = useState<string>(""); // dollars
  // Seed the processing-fee mode toggle from the saved setting once it loads.
  useEffect(() => {
    if (feesQ.data) setProcessingMode(feesQ.data.processingMode);
  }, [feesQ.data]);
  const saveFees = useMutation({
    mutationFn: () =>
      api.put("/admin/earnings/fee-settings", {
        platformBps: Math.round(parseFloat(platformPct || "0") * 100),
        processingBps: Math.round(parseFloat(processingPct || "0") * 100),
        processingMode,
        processingFlatCents: Math.round(parseFloat(processingFlat || "0") * 100),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "earnings", "fees"] }),
  });

  // Super admin: create settlement
  const [cAdmin, setCAdmin] = useState("");
  const [cKind, setCKind] = useState<"FULFILLMENT" | "STORAGE">("FULFILLMENT");
  const [cFrom, setCFrom] = useState("");
  const [cTo, setCTo] = useState("");
  const createSettlement = useMutation({
    mutationFn: () =>
      api.post("/admin/earnings/settlements", { adminUserId: cAdmin, kind: cKind, from: cFrom, to: cTo }),
    onSuccess: invalidate,
  });

  // Super admin: mark paid
  const markPaid = useMutation({
    mutationFn: (v: { id: string; receiptUrl: string }) =>
      api.post(`/admin/earnings/settlements/${v.id}/paid`, v.receiptUrl ? { receiptUrl: v.receiptUrl } : {}),
    onSuccess: invalidate,
  });

  // Super admin: reconcile (line-item breakdown behind a settlement number).
  const [breakdown, setBreakdown] = useState<Breakdown | null>(null);
  const reconcile = useMutation({
    mutationFn: () => {
      const p = new URLSearchParams({ adminUserId: cAdmin, kind: cKind, from: cFrom, to: cTo });
      return api.get<Breakdown>(`/admin/earnings/breakdown?${p.toString()}`);
    },
    onSuccess: (d) => setBreakdown(d),
  });

  const fees = feesQ.data;
  const admins = (adminsQ.data?.items ?? []).filter((a) => a.role === "ADMIN");

  // Per-settlement breakdown (audit an existing number). Lifted here so both
  // "My settlements" and "All settlements" tables can use it.
  const [openBreakId, setOpenBreakId] = useState<string | null>(null);
  const [breakById, setBreakById] = useState<Record<string, Breakdown>>({});
  const rowBreakdown = useMutation({
    mutationFn: (id: string) => api.get<Breakdown>(`/admin/earnings/settlements/${id}/breakdown`),
    onSuccess: (d, id) => setBreakById((m) => ({ ...m, [id]: d })),
  });
  function toggleRowBreakdown(id: string) {
    if (openBreakId === id) {
      setOpenBreakId(null);
      return;
    }
    setOpenBreakId(id);
    if (!breakById[id]) rowBreakdown.mutate(id);
  }

  function SettlementRows({ rows, mine }: { rows: Settlement[]; mine: boolean }) {
    return (
      <>
      <DataTable>
        <THead>
          {!mine ? <Th>Admin</Th> : null}
          <Th>Kind</Th>
          <Th>Period</Th>
          <Th align="right">Gross</Th>
          <Th align="right">Net</Th>
          <Th>Status</Th>
          <Th align="right">Action</Th>
        </THead>
        <TBody>
          {rows.map((s) => (
            <TR key={s.id}>
              {!mine ? <Td>{s.admin_email}</Td> : null}
              <Td mono>{s.kind}</Td>
              <Td className="text-text-muted">
                {s.period_start.slice(0, 10)} → {s.period_end.slice(0, 10)}
              </Td>
              <Td num>{money(s.gross_cents)}</Td>
              <Td num strong>{money(s.net_cents)}</Td>
              <Td><StatusPill tone={TONE[s.status]}>{s.status.replace(/_/g, " ")}</StatusPill></Td>
              <Td align="right">
                <span className="flex flex-wrap justify-end gap-2">
                  <button className="font-mono text-[11px] uppercase tracking-[1.2px] text-ink hover:text-amber"
                    onClick={() => toggleRowBreakdown(s.id)}>
                    {openBreakId === s.id ? "hide" : "breakdown"}
                  </button>
                  {mine && s.status === "PAID_AWAITING" ? (
                    <>
                      <button className="font-mono text-[11px] uppercase tracking-[1.2px] text-success hover:text-ink"
                        onClick={() => respond.mutate({ id: s.id, outcome: "CONFIRMED" })}>confirm</button>
                      <button className="font-mono text-[11px] uppercase tracking-[1.2px] text-error hover:text-ink"
                        onClick={() => respond.mutate({ id: s.id, outcome: "DISPUTED" })}>dispute</button>
                    </>
                  ) : null}
                  {s.receipt_url ? (
                    <a href={s.receipt_url} target="_blank" rel="noreferrer"
                      className="font-mono text-[11px] uppercase tracking-[1.2px] text-text hover:text-ink">receipt</a>
                  ) : null}
                  {!mine && s.status === "PENDING" ? (
                    <button className="font-mono text-[11px] uppercase tracking-[1.2px] text-ink hover:text-amber"
                      onClick={() => {
                        const url = window.prompt("Receipt URL (optional):") ?? "";
                        markPaid.mutate({ id: s.id, receiptUrl: url });
                      }}>mark paid</button>
                  ) : null}
                </span>
              </Td>
            </TR>
          ))}
        </TBody>
      </DataTable>

      {openBreakId && rows.some((s) => s.id === openBreakId) ? (
        rowBreakdown.isPending && !breakById[openBreakId] ? (
          <p className="mt-3 font-mono text-mono-label uppercase text-text-muted">Loading breakdown…</p>
        ) : breakById[openBreakId] ? (
          <div className="mt-3">
            <BreakdownView data={breakById[openBreakId]!} />
          </div>
        ) : null
      ) : null}
      </>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <PageHeader eyebrow="  Earnings" title="Admin earnings & payments"
        description="Your settlements and their payment status. Confirm once you've received a payment." />

      <section className="rounded-md border border-line bg-white p-6">
        <h2 className="mb-3 font-mono text-mono-label uppercase text-text-muted">My settlements</h2>
        {mineQ.data && mineQ.data.length > 0 ? (
          <SettlementRows rows={mineQ.data} mine />
        ) : (
          <p className="text-body-sm text-text-muted">No settlements yet.</p>
        )}
      </section>

      {isSuper ? (
        <>
          <section className="rounded-md border border-line bg-white p-6">
            <h2 className="mb-1 font-mono text-mono-label uppercase text-text-muted">Fee percentages</h2>
            <p className="mb-4 text-body-sm text-text-muted">
              Platform fee comes off gross fulfillment earnings; the processing fee comes off the remainder
              (and is the only deduction on Canada storage). The processing fee can be a percentage or a flat
              dollar amount per settlement — use flat for wire-transfer payouts, which banks charge as a fixed
              fee rather than a percentage. Changes apply to future settlements only.
            </p>
            <div className="grid gap-3 md:grid-cols-3">
              <Field label="Platform fee (%)">
                <Input type="number" step="0.1" min={0} max={100}
                  placeholder={fees ? (fees.platformBps / 100).toString() : "6"}
                  value={platformPct} onChange={(e) => setPlatformPct(e.target.value)} />
              </Field>
              <Field label="Processing fee">
                <div className="flex items-stretch gap-2">
                  <div className="inline-flex overflow-hidden rounded-sm border border-line-strong">
                    <button type="button"
                      onClick={() => setProcessingMode("PERCENT")}
                      className={`px-3 font-mono text-[12px] uppercase tracking-[1px] ${processingMode === "PERCENT" ? "bg-ink text-white" : "bg-white text-text-muted hover:text-ink"}`}>%</button>
                    <button type="button"
                      onClick={() => setProcessingMode("FLAT")}
                      className={`px-3 font-mono text-[12px] uppercase tracking-[1px] ${processingMode === "FLAT" ? "bg-ink text-white" : "bg-white text-text-muted hover:text-ink"}`}>$</button>
                  </div>
                  {processingMode === "PERCENT" ? (
                    <Input type="number" step="0.1" min={0} max={100}
                      placeholder={fees ? (fees.processingBps / 100).toString() : "0"}
                      value={processingPct} onChange={(e) => setProcessingPct(e.target.value)} />
                  ) : (
                    <Input type="number" step="0.01" min={0}
                      placeholder={fees ? (fees.processingFlatCents / 100).toFixed(2) : "25.00"}
                      value={processingFlat} onChange={(e) => setProcessingFlat(e.target.value)} />
                  )}
                </div>
              </Field>
              <div className="flex items-end">
                <Button variant="primary" loading={saveFees.isPending} onClick={() => saveFees.mutate()}>
                  Save fees
                </Button>
              </div>
            </div>
            {fees ? (
              <p className="mt-2 text-body-sm text-text-muted">
                Current: platform {(fees.platformBps / 100).toFixed(1)}%, processing{" "}
                {fees.processingMode === "FLAT"
                  ? `$${(fees.processingFlatCents / 100).toFixed(2)} flat`
                  : `${(fees.processingBps / 100).toFixed(1)}%`}.
              </p>
            ) : null}
          </section>

          <section className="rounded-md border border-line bg-white p-6">
            <h2 className="mb-1 font-mono text-mono-label uppercase text-text-muted">Create a settlement</h2>
            <p className="mb-3 text-body-sm text-text-muted">
              Pick an admin, kind, and dates, then <strong>Reconcile</strong> to preview the exact
              orders/PSNs that make up the pay (and which are excluded as cancelled/rejected/refunded)
              before you <strong>Create</strong> the settlement. Reconcile only shows the breakdown —
              it doesn&apos;t pay anything.
            </p>
            <div className="grid gap-3 md:grid-cols-5">
              <Field label="Admin">
                <select className={selectCls} value={cAdmin} onChange={(e) => setCAdmin(e.target.value)}>
                  <option value="">Pick…</option>
                  {admins.map((a) => <option key={a.id} value={a.id}>{a.email}</option>)}
                </select>
              </Field>
              <Field label="Kind">
                <select className={selectCls} value={cKind} onChange={(e) => setCKind(e.target.value as "FULFILLMENT" | "STORAGE")}>
                  <option value="FULFILLMENT">Fulfillment</option>
                  <option value="STORAGE">Storage</option>
                </select>
              </Field>
              <Field label="From"><Input type="date" value={cFrom} onChange={(e) => setCFrom(e.target.value)} /></Field>
              <Field label="To"><Input type="date" value={cTo} onChange={(e) => setCTo(e.target.value)} /></Field>
              <div className="flex items-end gap-2">
                <Button variant="outline" disabled={!cAdmin || !cFrom || !cTo}
                  loading={reconcile.isPending} onClick={() => reconcile.mutate()}>
                  Reconcile
                </Button>
                <Button variant="primary" disabled={!cAdmin || !cFrom || !cTo}
                  loading={createSettlement.isPending} onClick={() => createSettlement.mutate()}>
                  Create
                </Button>
              </div>
            </div>

            {/* Reconciliation breakdown — which orders / PSNs make up the number,
                and which were excluded (cancelled / rejected / refunded). */}
            {breakdown ? (
              <div className="mt-6">
                <BreakdownView data={breakdown} />
              </div>
            ) : null}
          </section>

          <section className="rounded-md border border-line bg-white p-6">
            <h2 className="mb-3 font-mono text-mono-label uppercase text-text-muted">All settlements</h2>
            {allQ.data && allQ.data.length > 0 ? (
              <SettlementRows rows={allQ.data} mine={false} />
            ) : (
              <p className="text-body-sm text-text-muted">No settlements yet.</p>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}

/**
 * Line-item reconciliation: which orders / PSNs make up a settlement or
 * preview number, and which were excluded (cancelled / rejected / refunded)
 * and why. Shared by the create-preview panel and each existing settlement row.
 */
function BreakdownView({ data }: { data: Breakdown }): JSX.Element {
  return (
    <div className="rounded-md border border-line bg-cream/30 p-5">
      <div className="flex flex-wrap items-baseline gap-6">
        <div>
          <div className="font-mono text-mono-label uppercase text-text-muted">
            Net payable
          </div>
          <div className="text-h3 font-semibold tabular-nums text-ink">
            {money(data.netPayableCents)}
          </div>
          <div className="mt-0.5 text-body-sm text-text-muted">after fees — this is what the admin is paid</div>
        </div>
        {data.excludedCents > 0 ? (
          <div>
            <div className="font-mono text-mono-label uppercase text-text-muted">
              Excluded (cancelled / rejected / refunded)
            </div>
            <div className="text-h3 font-semibold tabular-nums text-error line-through">
              {money(data.excludedCents)}
            </div>
          </div>
        ) : null}
      </div>

      {/* Gross → fees → net, so the number here always matches the Net column
          once the settlement is created (no "preview shows gross" surprise). */}
      <div className="mt-4 flex flex-col gap-1.5 border-t border-line pt-4 text-body-sm sm:max-w-sm">
        <div className="flex items-baseline justify-between">
          <span className="text-text-muted">Gross (counted charges)</span>
          <span className="tabular-nums text-ink">{money(data.includedCents)}</span>
        </div>
        {data.platformFeeCents > 0 ? (
          <div className="flex items-baseline justify-between">
            <span className="text-text-muted">Platform fee ({(data.platformBps / 100).toFixed(data.platformBps % 100 ? 1 : 0)}%)</span>
            <span className="tabular-nums text-error">−{money(data.platformFeeCents)}</span>
          </div>
        ) : null}
        {data.processingFeeCents > 0 ? (
          <div className="flex items-baseline justify-between">
            <span className="text-text-muted">
              Processing fee ({data.processingMode === "FLAT"
                ? "flat"
                : `${(data.processingBps / 100).toFixed(data.processingBps % 100 ? 1 : 0)}%`})
            </span>
            <span className="tabular-nums text-error">−{money(data.processingFeeCents)}</span>
          </div>
        ) : null}
        <div className="flex items-baseline justify-between border-t border-line pt-1.5 font-semibold">
          <span className="text-ink">Net payable</span>
          <span className="tabular-nums text-ink">{money(data.netPayableCents)}</span>
        </div>
      </div>

      {data.items.length === 0 ? (
        <p className="mt-4 text-body-sm text-text-muted">
          No charges in this period for this admin.
        </p>
      ) : (
        <div className="mt-4">
          <DataTable>
            <THead>
              <Th>Reference</Th>
              <Th>Type</Th>
              <Th align="right">Amount</Th>
              <Th>Counts?</Th>
              <Th>Reason</Th>
            </THead>
            <TBody>
              {data.items.map((it, i) => (
                <TR key={i}>
                  <Td mono>{it.label}</Td>
                  <Td className="text-text-muted">{it.kind}</Td>
                  <Td num className={it.counted ? "tabular-nums" : "tabular-nums text-text-subtle line-through"}>
                    {money(it.amountCents)}
                  </Td>
                  <Td>
                    {it.counted ? (
                      <StatusPill tone="success">Counted</StatusPill>
                    ) : (
                      <StatusPill tone="error">Excluded</StatusPill>
                    )}
                  </Td>
                  <Td className="text-body-sm text-text-muted">{it.reason ?? "—"}</Td>
                </TR>
              ))}
            </TBody>
          </DataTable>
        </div>
      )}
    </div>
  );
}
