'use client';

import { authFetch } from '../auth';

/**
 * PRINTELYX operator console — Pricing & services editor.
 *
 * Per-page rate rules with volume slabs, add-on services and read-only
 * billing behavior. Saving is a full replace (PUT /api/console/pricing):
 * a rule keeps its server id only if it came from the server, prices are
 * edited in rupees but stored and sent as paise, and server validation
 * errors surface both as a toast (useApiAction) and an inline banner.
 */

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Plus, Tags, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Chip, ColorModeChip, ConfirmDialog, EmptyState, ErrorState, KeyValue,
  PageHeader, SectionCard, TableSkeleton, money, useApiAction,
} from '../kit';
import { useConsoleFetch } from '../data';
import type { AddonDTO, PricingResponse } from '../types';

// ─── Types & constants ────────────────────────────────────────────────

/** A price rule under edit — new rules have no server id yet. */
type EditableRule = {
  id?: string;
  localKey?: string;
  paperSize: string;
  paperType: string;
  colorMode: 'BW' | 'COLOR';
  sides: 'SINGLE' | 'DOUBLE';
  slabs: { minPages: number; perPagePaise: number }[];
  active: boolean;
};

type Original = { rules: EditableRule[]; addons: AddonDTO[] };

const PAPER_SIZES = ['A4', 'A3', 'A5', 'LETTER', 'LEGAL'];
const PAPER_TYPES = ['PLAIN', 'BOND'];

const ADDON_UNIT_LABELS: Record<string, string> = {
  PER_ORDER: 'per order',
  PER_SHEET: 'per sheet',
  PER_COPY: 'per copy',
};
const PAYMENT_MODE_LABELS: Record<string, string> = {
  UPI_THEN_PRINT: 'UPI before print',
  PRINT_THEN_PAY: 'Print, then pay',
  BOTH: 'Both',
};
const COLOR_BILLING_LABELS: Record<string, string> = {
  PER_PAGE_ACTUAL: 'Per page actual',
  SHEET_AS_COLOR: 'Sheet counts as color',
};

// ─── Helpers ──────────────────────────────────────────────────────────

const cloneRules = (rs: readonly EditableRule[]): EditableRule[] =>
  rs.map((r) => ({ ...r, slabs: r.slabs.map((s) => ({ ...s })) }));
const cloneAddons = (as: readonly AddonDTO[]): AddonDTO[] => as.map((a) => ({ ...a }));

/** Content signatures drive dirty tracking and reseed decisions. */
const rulesSig = (rs: readonly EditableRule[]): string =>
  JSON.stringify(
    rs.map((r) => [
      r.id ?? null, r.paperSize, r.paperType, r.colorMode, r.sides, r.active,
      r.slabs.map((s) => [s.minPages, s.perPagePaise]),
    ]),
  );
const addonsSig = (as: readonly AddonDTO[]): string =>
  JSON.stringify(as.map((a) => [a.id, a.label, a.pricePaise, a.active]));

const describeRule = (r: EditableRule): string =>
  `${r.paperSize} ${r.paperType.toLowerCase()} ${r.colorMode === 'BW' ? 'B&W' : 'color'} ${r.sides === 'SINGLE' ? 'single-sided' : 'double-sided'}`;

// ─── Component ────────────────────────────────────────────────────────

export function PricingView() {
  const { data, error, loading, refetch } = useConsoleFetch<PricingResponse>('/api/console/pricing');
  const { busy, run } = useApiAction();

  const [rules, setRules] = useState<EditableRule[]>([]);
  const [addons, setAddons] = useState<AddonDTO[]>([]);
  const [original, setOriginal] = useState<Original>({ rules: [], addons: [] });
  const [ready, setReady] = useState(false);
  const [deleteRuleIdx, setDeleteRuleIdx] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const lastSeededRef = useRef<unknown>(null);
  const newRuleSeqRef = useRef(0);

  // Seed the editor when fresh data arrives. A refresh never clobbers
  // unsaved edits: new data is only applied while the editor is clean.
  useEffect(() => {
    if (!data) return;
    if (lastSeededRef.current === data) return;
    const incomingRules = cloneRules(data.rules);
    const incomingAddons = cloneAddons(data.addons);
    const sameAsLoaded =
      rulesSig(incomingRules) === rulesSig(original.rules) &&
      addonsSig(incomingAddons) === addonsSig(original.addons);
    if (sameAsLoaded) {
      lastSeededRef.current = data;
      return;
    }
    const hasEdits =
      rulesSig(rules) !== rulesSig(original.rules) ||
      addonsSig(addons) !== addonsSig(original.addons);
    if (hasEdits) return; // keep the operator's unsaved work
    lastSeededRef.current = data;
    setOriginal({ rules: incomingRules, addons: incomingAddons });
    setRules(cloneRules(incomingRules));
    setAddons(cloneAddons(incomingAddons));
    setReady(true);
  }, [data, rules, addons, original]);

  const dirty =
    rulesSig(rules) !== rulesSig(original.rules) ||
    addonsSig(addons) !== addonsSig(original.addons);

  // A stale validation banner clears once the editor is clean again.
  useEffect(() => {
    if (!dirty) setSaveError(null);
  }, [dirty]);

  // ── Rule editing ──

  const updateRule = (idx: number, patch: Partial<EditableRule>) =>
    setRules((rs) => rs.map((r, i) => (i === idx ? { ...r, ...patch } : r)));

  const updateSlabPaise = (ruleIdx: number, slabIdx: number, paise: number) =>
    setRules((rs) =>
      rs.map((r, i) =>
        i === ruleIdx
          ? { ...r, slabs: r.slabs.map((s, j) => (j === slabIdx ? { ...s, perPagePaise: paise } : s)) }
          : r,
      ),
    );

  const removeSlab = (ruleIdx: number, slabIdx: number) =>
    setRules((rs) =>
      rs.map((r, i) => (i === ruleIdx ? { ...r, slabs: r.slabs.filter((_, j) => j !== slabIdx) } : r)),
    );

  const addSlab = (ruleIdx: number) =>
    setRules((rs) =>
      rs.map((r, i) => {
        if (i !== ruleIdx) return r;
        const last = r.slabs[r.slabs.length - 1];
        return {
          ...r,
          slabs: [
            ...r.slabs,
            { minPages: (last?.minPages ?? 0) + 50, perPagePaise: last?.perPagePaise ?? 200 },
          ],
        };
      }),
    );

  const addRule = () =>
    setRules((rs) => [
      ...rs,
      {
        localKey: `new-${++newRuleSeqRef.current}`,
        paperSize: 'A4',
        paperType: 'PLAIN',
        colorMode: 'BW',
        sides: 'SINGLE',
        slabs: [{ minPages: 1, perPagePaise: 200 }],
        active: true,
      },
    ]);

  // ── Save / reset ──

  const reset = () => {
    setRules(cloneRules(original.rules));
    setAddons(cloneAddons(original.addons));
    setSaveError(null);
  };

  const save = async () => {
    if (!dirty || busy) return;
    setSaveError(null);
    const payload = {
      rules: rules.map((r) => ({
        ...(r.id ? { id: r.id } : {}),
        paperSize: r.paperSize,
        paperType: r.paperType,
        colorMode: r.colorMode,
        sides: r.sides,
        slabs: r.slabs.map((s) => ({ minPages: s.minPages, perPagePaise: s.perPagePaise })),
        active: r.active,
      })),
      addons: addons.map((a) => ({ id: a.id, label: a.label, pricePaise: a.pricePaise, active: a.active })),
    };
    // Hold the server message so rule-level validation can also show inline.
    const held = { message: null as string | null };
    const result = await run(
      async () => {
        const res = await authFetch('/api/console/pricing', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          try {
            const body = (await res.clone().json()) as { error?: string };
            held.message = body.error ?? `Request failed (${res.status})`;
          } catch {
            held.message = `Request failed (${res.status})`;
          }
        }
        return res;
      },
      {
        onDone: () => {
          // The editor already mirrors what was sent; the refetch that
          // follows normalizes ids and server-rounded values.
          setOriginal({ rules: cloneRules(rules), addons: cloneAddons(addons) });
          void refetch();
        },
      },
    );
    if (result === null && held.message && /rule|slab/i.test(held.message)) {
      setSaveError(held.message);
    }
  };

  // ── States ──

  if (loading && !data) return <PricingSkeleton />;
  if (error && !ready) return <ErrorState message={error} onRetry={() => void refetch()} />;
  if (!ready) return <PricingSkeleton />;

  const billing = data?.billing;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Pricing"
        description="Per-page rates, volume slabs and add-on services"
        actions={
          <>
            {dirty && <UnsavedChip />}
            {dirty && (
              <Button variant="outline" size="sm" className="h-8 text-[13px]" onClick={reset} disabled={busy}>
                Reset
              </Button>
            )}
            <Button
              size="sm"
              className="h-8 bg-[var(--px-primary)] text-[13px] text-[var(--px-primary-ink)] hover:bg-[var(--px-primary-hover)]"
              onClick={() => void save()}
              disabled={!dirty || busy}
            >
              Save changes
            </Button>
          </>
        }
      />

      {saveError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[var(--px-radius)] border px-3 py-2.5 text-[12px] font-bold leading-5"
          style={{
            background: 'var(--px-danger-soft)',
            borderColor: 'var(--px-danger-border)',
            color: 'var(--px-danger-ink)',
          }}
        >
          <AlertTriangle className="mt-0.5 size-3.5 flex-none" aria-hidden="true" />
          <span>{saveError}</span>
        </div>
      )}

      {/* ── Per-page rates ── */}
      <SectionCard
        title="Per-page rates"
        description="Volume slabs apply from their page count upwards"
      >
        {rules.length === 0 ? (
          <EmptyState
            icon={<Tags className="size-5" />}
            title="No rate rules"
            description="Add a rate so orders can be priced. Every combination of paper, color and sides can carry its own volume slabs."
          />
        ) : (
          <ul className="divide-y divide-[var(--px-border)]">
            {rules.map((rule, i) => (
              <li key={rule.id ?? rule.localKey} className={`px-4 py-3.5 ${rule.active ? '' : 'opacity-60'}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <Select value={rule.paperSize} onValueChange={(v) => updateRule(i, { paperSize: v })}>
                    <SelectTrigger
                      size="sm"
                      aria-label={`Paper size — ${describeRule(rule)}`}
                      className="w-[72px] rounded-[var(--px-radius-sm)] px-2 text-[12px] font-bold shadow-none"
                      style={{ borderColor: 'var(--px-border-strong)', background: 'var(--px-surface)', color: 'var(--px-ink)' }}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="border-[var(--px-border)]" style={{ background: 'var(--px-surface)', color: 'var(--px-ink)' }}>
                      {PAPER_SIZES.map((s) => (
                        <SelectItem key={s} value={s} className="text-[13px] focus:bg-[var(--px-primary-soft)] focus:text-[var(--px-primary)]">
                          {s}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Select value={rule.paperType} onValueChange={(v) => updateRule(i, { paperType: v })}>
                    <SelectTrigger
                      size="sm"
                      aria-label={`Paper type — ${describeRule(rule)}`}
                      className="w-[84px] rounded-[var(--px-radius-sm)] px-2 text-[12px] shadow-none"
                      style={{ borderColor: 'var(--px-border-strong)', background: 'var(--px-surface)', color: 'var(--px-ink-2)' }}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="border-[var(--px-border)]" style={{ background: 'var(--px-surface)', color: 'var(--px-ink)' }}>
                      {PAPER_TYPES.map((t) => (
                        <SelectItem key={t} value={t} className="text-[13px] focus:bg-[var(--px-primary-soft)] focus:text-[var(--px-primary)]">
                          {t.charAt(0) + t.slice(1).toLowerCase()}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Select value={rule.colorMode} onValueChange={(v) => updateRule(i, { colorMode: v as 'BW' | 'COLOR' })}>
                    <SelectTrigger
                      size="sm"
                      aria-label={`Color mode — ${describeRule(rule)}`}
                      className="w-[92px] rounded-[var(--px-radius-sm)] px-2.5 shadow-none"
                      style={{ borderColor: 'var(--px-border-strong)', background: 'var(--px-surface)' }}
                    >
                      <ColorModeChip mode={rule.colorMode} />
                    </SelectTrigger>
                    <SelectContent className="border-[var(--px-border)]" style={{ background: 'var(--px-surface)', color: 'var(--px-ink)' }}>
                      <SelectItem value="BW" className="text-[13px] focus:bg-[var(--px-primary-soft)] focus:text-[var(--px-primary)]">B&W</SelectItem>
                      <SelectItem value="COLOR" className="text-[13px] focus:bg-[var(--px-primary-soft)] focus:text-[var(--px-primary)]">Color</SelectItem>
                    </SelectContent>
                  </Select>

                  <Select value={rule.sides} onValueChange={(v) => updateRule(i, { sides: v as 'SINGLE' | 'DOUBLE' })}>
                    <SelectTrigger
                      size="sm"
                      aria-label={`Sides — ${describeRule(rule)}`}
                      className="w-[88px] rounded-[var(--px-radius-sm)] px-2 text-[12px] shadow-none"
                      style={{ borderColor: 'var(--px-border-strong)', background: 'var(--px-surface)', color: 'var(--px-ink-2)' }}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="border-[var(--px-border)]" style={{ background: 'var(--px-surface)', color: 'var(--px-ink)' }}>
                      <SelectItem value="SINGLE" className="text-[13px] focus:bg-[var(--px-primary-soft)] focus:text-[var(--px-primary)]">Single</SelectItem>
                      <SelectItem value="DOUBLE" className="text-[13px] focus:bg-[var(--px-primary-soft)] focus:text-[var(--px-primary)]">Double</SelectItem>
                    </SelectContent>
                  </Select>

                  <div className="ml-auto flex items-center gap-2.5">
                    <Switch
                      checked={rule.active}
                      onCheckedChange={(v) => updateRule(i, { active: v })}
                      aria-label={`Rule active — ${describeRule(rule)}`}
                      className="data-[state=checked]:bg-[var(--px-primary)]"
                    />
                    <button
                      type="button"
                      onClick={() => setDeleteRuleIdx(i)}
                      aria-label={`Delete rule — ${describeRule(rule)}`}
                      className="flex size-8 items-center justify-center rounded-[var(--px-radius-sm)] text-[var(--px-ink-4)] transition-colors hover:bg-[var(--px-danger-soft)] hover:text-[var(--px-danger-ink)]"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {rule.slabs.map((slab, j) => (
                    <div
                      key={`${slab.minPages}-${j}`}
                      className="flex items-center gap-1.5 rounded-[var(--px-radius-sm)] border border-[var(--px-border)] bg-[var(--px-surface-2)] py-1 pl-2 pr-1"
                    >
                      <span className="whitespace-nowrap text-[12px] text-[var(--px-ink-3)]">
                        from <span className="px-num font-bold text-[var(--px-ink-2)]">{slab.minPages}</span> pg
                      </span>
                      <span className="text-[12px] font-bold text-[var(--px-ink-2)]" aria-hidden="true">₹</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        step={0.5}
                        min={0.5}
                        value={slab.perPagePaise / 100}
                        onChange={(e) => updateSlabPaise(i, j, Math.round(Number(e.target.value) * 100))}
                        aria-label={`Per-page price in rupees from ${slab.minPages} pages — ${describeRule(rule)}`}
                        className="px-num h-7 w-20 rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] bg-[var(--px-surface)] px-1.5 text-right text-[13px] font-bold text-[var(--px-ink)] focus:border-[var(--px-primary)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => removeSlab(i, j)}
                        disabled={rule.slabs.length <= 1}
                        aria-label={`Remove slab from ${slab.minPages} pages — ${describeRule(rule)}`}
                        className="flex size-7 items-center justify-center rounded text-[var(--px-ink-4)] transition-colors hover:bg-[var(--px-danger-soft)] hover:text-[var(--px-danger-ink)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[var(--px-ink-4)]"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => addSlab(i)}
                    className="inline-flex h-7 items-center gap-1 rounded-[var(--px-radius-sm)] px-1.5 text-[12px] font-bold text-[var(--px-primary)] transition-colors hover:bg-[var(--px-primary-soft)]"
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    Add volume slab
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="border-t border-[var(--px-border)] px-4 py-3">
          <Button variant="outline" size="sm" className="h-8 text-[13px]" onClick={addRule}>
            <Plus className="size-3.5" aria-hidden="true" />
            Add rate
          </Button>
        </div>
      </SectionCard>

      {/* ── Add-on services ── */}
      <SectionCard title="Add-on services" description="Optional extras customers can attach to orders">
        <ul className="divide-y divide-[var(--px-border)]">
          {addons.map((a, i) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2.5 px-4 py-3">
              <input
                type="text"
                value={a.label}
                onChange={(e) => setAddons((as) => as.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                aria-label={`Label for the ${a.kind.replace(/_/g, ' ')} add-on`}
                className="h-8 min-w-[160px] flex-1 rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] bg-[var(--px-surface)] px-2.5 text-[13px] font-bold text-[var(--px-ink)] focus:border-[var(--px-primary)] focus:outline-none"
              />
              <div className="flex items-center gap-1.5">
                <span className="text-[12px] font-bold text-[var(--px-ink-2)]" aria-hidden="true">₹</span>
                <input
                  type="number"
                  inputMode="decimal"
                  step={0.5}
                  min={0.5}
                  value={a.pricePaise / 100}
                  onChange={(e) =>
                    setAddons((as) => as.map((x, j) => (j === i ? { ...x, pricePaise: Math.round(Number(e.target.value) * 100) } : x)))
                  }
                  aria-label={`Price in rupees for ${a.label}`}
                  className="px-num h-8 w-20 rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] bg-[var(--px-surface)] px-1.5 text-right text-[13px] font-bold text-[var(--px-ink)] focus:border-[var(--px-primary)] focus:outline-none"
                />
              </div>
              <Chip>{ADDON_UNIT_LABELS[a.pricingUnit] ?? a.pricingUnit}</Chip>
              <Switch
                checked={a.active}
                onCheckedChange={(v) => setAddons((as) => as.map((x, j) => (j === i ? { ...x, active: v } : x)))}
                aria-label={`${a.label} active`}
                className="data-[state=checked]:bg-[var(--px-primary)]"
              />
            </li>
          ))}
        </ul>
      </SectionCard>

      {/* ── Billing behavior (read-only) ── */}
      <SectionCard title="Billing behavior" description="Shop-level billing rules">
        <dl className="px-4 py-1">
          <KeyValue label="Urgency surcharge">{billing ? money(billing.urgencySurchargePaise) : '—'}</KeyValue>
          <KeyValue label="Payment mode">{billing ? (PAYMENT_MODE_LABELS[billing.paymentMode] ?? billing.paymentMode) : '—'}</KeyValue>
          <KeyValue label="Color sheet billing">{billing ? (COLOR_BILLING_LABELS[billing.colorSheetBilling] ?? billing.colorSheetBilling) : '—'}</KeyValue>
        </dl>
        <p className="border-t border-[var(--px-border)] px-4 py-2.5 text-[12px] text-[var(--px-ink-3)]">
          Editable in Shop Settings.
        </p>
      </SectionCard>

      <ConfirmDialog
        open={deleteRuleIdx !== null}
        onOpenChange={(v) => { if (!v) setDeleteRuleIdx(null); }}
        title="Delete rate rule"
        description={
          deleteRuleIdx !== null && rules[deleteRuleIdx]
            ? `Remove the ${describeRule(rules[deleteRuleIdx])} rule? Nothing is deleted until you save.`
            : ''
        }
        confirmLabel="Delete rule"
        destructive
        onConfirm={() => {
          if (deleteRuleIdx !== null) setRules((rs) => rs.filter((_, i) => i !== deleteRuleIdx));
          setDeleteRuleIdx(null);
        }}
      />
    </div>
  );
}

// ─── Local subcomponents ──────────────────────────────────────────────

function UnsavedChip() {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold"
      style={{
        background: 'var(--px-warning-soft)',
        borderColor: 'var(--px-warning-border)',
        color: 'var(--px-warning-ink)',
      }}
    >
      <span className="px-dot" style={{ background: 'var(--px-warning-ink)' }} aria-hidden="true" />
      Unsaved changes
    </span>
  );
}

function PricingSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <div className="space-y-2">
        <div className="px-skeleton h-7 w-40" />
        <div className="px-skeleton h-4 w-80" />
      </div>
      <div className="px-card"><TableSkeleton rows={5} cols={4} /></div>
      <div className="px-card"><TableSkeleton rows={3} cols={3} /></div>
    </div>
  );
}
