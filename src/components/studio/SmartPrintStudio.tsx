'use client';

/**
 * Smart Print Studio — the main orchestrator.
 *
 * A premium 5-step document-upload + print-configuration experience that
 * wraps the EXISTING Printelyx backend. No mock data, no new APIs.
 *
 * Steps: Upload → Print settings → Review → Payment → Confirmation
 *
 * State management follows the existing project pattern (React useState +
 * localStorage/IndexedDB persistence — no new libraries). The draft is
 * persisted on every change and restored on mount so a refresh never loses
 * progress.
 *
 * The server quote is authoritative — the client never invents prices. The
 * quote is debounced-refreshed whenever a file's settings or page modes
 * change, and re-validated at place-order time (409 PRICES_CHANGED).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ShopCapabilities, StudioFile, StudioStep, Quote, PlacedOrder, PrintSettings, DEFAULT_SETTINGS, formatRupees, STEP_ORDER } from './types';
import { estimateWaitMinutes } from '@/lib/queue/wait-estimate';
import type { PaymentStatus } from './steps/StepConfirmation';
import {
  startUpload, uploadChunk, cancelUpload, completeUpload, uploadStatus,
  pollFile, fetchQuote, saveSpec, placeOrder, submitPayment,
  CHUNK_SIZE, MAX_FILE_BYTES, MAX_ORDER_BYTES, retryWithBackoff,
} from './studio-api';
import { StudioStepper } from './StudioStepper';
import { StudioSummary } from './StudioSummary';
import { useUndoableRemove } from '@/components/interactions/animated-undo';
import { DirectionalSlide } from '@/components/interactions/directional-slide';
import { StepUpload } from './steps/StepUpload';
import { StepPrintSettings } from './steps/StepPrintSettings';
import { StepPreview } from './steps/StepPreview';
import { StepPayment } from './steps/StepPayment';
import { StepConfirmation } from './steps/StepConfirmation';
import { buildUpiIntentUrl } from '@/lib/payments/upi';
import { saveRecentOrder } from '@/lib/customer/recent-orders';
import { savePendingOrder, readPendingOrder, clearPendingOrder, markUpiLaunched, consumeUpiReturnFlag } from '@/lib/customer/order-restore';
import { useApiClient } from '@/components/portal/use-api-client';

const DRAFT_KEY = 'printelyx:studio-draft';
const QUOTE_DEBOUNCE_MS = 600;
const POLL_INTERVAL_MS = 2000;
const POLL_MAX_MS = 120_000;

interface DraftSnapshot {
  orderId: string | null;
  orderToken: string | null;
  files: Array<{
    id: string;
    fileId: string | null;
    uploadId: string | null;
    name: string;
    mimeType: string;
    sizeBytes: number;
    pageCount: number | null;
    settings: PrintSettings;
  }>;
  customerName: string;
  customerPhone: string;
  note: string;
  /** Selected order-level add-on IDs (binding / staple / lamination).
   * Optional — drafts saved before the add-on picker existed lack it. */
  addonIds?: string[];
}

function loadDraft(shopSlug: string): DraftSnapshot | null {
  try {
    const raw = localStorage.getItem(`${DRAFT_KEY}:${shopSlug}`);
    if (!raw) return null;
    return JSON.parse(raw) as DraftSnapshot;
  } catch { return null; }
}

function saveDraft(shopSlug: string, draft: DraftSnapshot): void {
  try { localStorage.setItem(`${DRAFT_KEY}:${shopSlug}`, JSON.stringify(draft)); } catch { /* ignore */ }
}

function clearDraft(shopSlug: string): void {
  try { localStorage.removeItem(`${DRAFT_KEY}:${shopSlug}`); } catch { /* ignore */ }
}

let idCounter = 0;
function tempId(): string {
  idCounter += 1;
  return `tmp-${Date.now()}-${idCounter}`;
}

export interface SmartPrintStudioProps {
  shop: ShopCapabilities;
  shopName: string;
}

export function SmartPrintStudio({ shop, shopName }: SmartPrintStudioProps) {
  const api = useApiClient();
  const [step, setStep] = useState<StudioStep>('upload');
  const [files, setFiles] = useState<StudioFile[]>([]);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [orderToken, setOrderToken] = useState<string | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [note, setNote] = useState('');
  // Order-level add-on selection (binding / staple / lamination). The IDs
  // feed the quote request (debounced refresh below) and the final order
  // payload — the server prices them; the client never computes money.
  const [addonIds, setAddonIds] = useState<string[]>([]);
  const [placed, setPlaced] = useState<PlacedOrder | null>(null);
  const [pricesChanged, setPricesChanged] = useState<number | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('submitted');
  const [rejectReason, setRejectReason] = useState<string | null>(null);
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [upiReturned, setUpiReturned] = useState(false);

  const abortersRef = useRef<Map<string, AbortController>>(new Map());
  const pollTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const quoteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quoteAbortRef = useRef<AbortController | null>(null);
  const restoredRef = useRef(false);

  /* ── Restore draft on mount ─────────────────────────────────────────── */
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    const draft = loadDraft(shop.slug);
    if (draft) {
      setOrderId(draft.orderId);
      setOrderToken(draft.orderToken);
      setCustomerName(draft.customerName);
      setCustomerPhone(draft.customerPhone);
      setNote(draft.note);
      // Restore the add-on selection, FILTERED to the shop's current active
      // catalog — an add-on the shopkeeper removed mid-draft must not keep
      // charging (the quote API also drops unknown IDs, but a clean state
      // keeps the picker and the quote in agreement).
      if (draft.addonIds?.length) {
        const catalog = new Set(shop.addons.map((a) => a.id));
        setAddonIds(draft.addonIds.filter((id) => catalog.has(id)));
      }
      setFiles(draft.files.map((f) => ({
        id: f.id,
        fileId: f.fileId,
        uploadId: f.uploadId,
        name: f.name,
        mimeType: f.mimeType,
        sizeBytes: f.sizeBytes,
        // Defect-1 fix (Feature 6): NEVER mark a restored file "ready" just
        // because a fileId exists — fileId is assigned at INIT, before any
        // byte is uploaded, so a refresh mid-upload previously showed a
        // half-uploaded file as "Ready" (and the Continue button let the
        // customer proceed into a broken quote). Only a server-confirmed
        // pageCount proves the file finished processing. Unverified files
        // start as "converting" and are verified via pollFile below — files
        // whose upload never completed surface as failed with a re-add
        // instruction instead of a silent lie.
        progress: f.pageCount != null ? 100 : 0,
        status: f.pageCount != null ? 'ready' : 'converting',
        pageCount: f.pageCount,
        thumbnails: [],
        colorSuggestion: null,
        settings: f.settings,
      })));

      // Defect-1 fix (Feature 6): verify every fileId-without-pageCount
      // against the server. If processing already finished, mark ready with
      // the real pageCount; if processing is still running, keep polling
      // (the poll cycle needs no File object — only fileId + orderToken);
      // if the file never completed processing (refresh mid-upload), mark
      // failed with a clear re-add instruction.
      for (const f of draft.files) {
        // Skip files already confirmed (pageCount) or unverifiable (no
        // fileId / no order token to authenticate the poll).
        if (!f.fileId || f.pageCount != null || !draft.orderToken) continue;
        const tempId = f.id;
        const orderToken = draft.orderToken;
        const startedAt = Date.now();
        const verify = async () => {
          try {
            const status = await pollFile(shop.slug, f.fileId!, orderToken);
            if (!status) {
              // Server unreachable or file gone — retry within the window.
              if (Date.now() - startedAt <= 30_000) {
                pollTimersRef.current.set(tempId, setTimeout(verify, POLL_INTERVAL_MS));
              } else {
                setFiles((fs) => fs.map((x) => x.id === tempId ? { ...x, status: 'failed', failReason: 'Could not reach the server — check your connection and re-add this file.' } : x));
              }
              return;
            }
            if (status.status === 'ready' || status.status === 'processed') {
              setFiles((fs) => fs.map((x) => x.id === tempId ? {
                ...x, status: 'ready', progress: 100, pageCount: status.pageCount,
                pageWidthPt: status.pageWidthPt, pageHeightPt: status.pageHeightPt,
                thumbnails: status.thumbnails ?? [], colorSuggestion: status.colorSuggestion,
              } : x));
              return;
            }
            if (status.failReason || status.status === 'failed') {
              setFiles((fs) => fs.map((x) => x.id === tempId ? { ...x, status: 'failed', failReason: status.failReason ?? 'Processing failed' } : x));
              return;
            }
            // Still converting server-side (e.g. the upload DID complete
            // right before the refresh) — keep polling within the window.
            if (Date.now() - startedAt > POLL_MAX_MS) {
              setFiles((fs) => fs.map((x) => x.id === tempId ? { ...x, status: 'failed', failReason: 'Upload was interrupted — re-add this file to continue.' } : x));
              return;
            }
            pollTimersRef.current.set(tempId, setTimeout(verify, POLL_INTERVAL_MS));
          } catch {
            setFiles((fs) => fs.map((x) => x.id === tempId ? { ...x, status: 'failed', failReason: 'Upload was interrupted — re-add this file to continue.' } : x));
          }
        };
        void verify();
      }
    }
    // Restore a placed-but-unpaid order (e.g. returning from UPI app).
    const pending = readPendingOrder();
    if (pending && pending.shopSlug === shop.slug) {
      setPlaced({ token: pending.token, orderNumber: pending.orderNumber, pickupCode: pending.pickupCode, totalPaise: pending.totalPaise, placedAt: pending.placedAt });
      setStep('payment');
    }
  }, [shop.slug]);

  /* ── Persist draft on every change ──────────────────────────────────── */
  useEffect(() => {
    if (!restoredRef.current) return;
    saveDraft(shop.slug, {
      orderId, orderToken,
      files: files.map((f) => ({
        id: f.id, fileId: f.fileId, uploadId: f.uploadId,
        name: f.name, mimeType: f.mimeType, sizeBytes: f.sizeBytes,
        pageCount: f.pageCount ?? null, settings: f.settings,
      })),
      customerName, customerPhone, note,
      addonIds,
    });
  }, [files, orderId, orderToken, customerName, customerPhone, note, addonIds, shop.slug]);

  /* ── Cleanup timers on unmount ──────────────────────────────────────── */
  useEffect(() => {
    const aborters = abortersRef.current;
    const polls = pollTimersRef.current;
    const quoteTimer = quoteTimerRef.current;
    return () => {
      polls.forEach((t) => clearTimeout(t));
      aborters.forEach((a) => a.abort());
      if (quoteTimer) clearTimeout(quoteTimer);
    };
  }, []);

  const readyFiles = useMemo(() => files.filter((f) => f.status === 'ready' && f.fileId && f.pageCount), [files]);
  const totalFiles = files.length;
  const totalPages = useMemo(() => readyFiles.reduce((sum, f) => sum + (f.pageCount ?? 0) * f.settings.copies, 0), [readyFiles]);
  const colourPages = useMemo(() => {
    return readyFiles.reduce((sum, f) => {
      if (f.settings.mode === 'colour') return sum + (f.pageCount ?? 0);
      if (f.settings.mode === 'mixed') return sum + f.settings.colourPages.length;
      return sum;
    }, 0);
  }, [readyFiles]);
  const bwPages = totalPages - colourPages;

  /* ── Estimated ready time (research item #8) ─────────────────────
   * The customer's OWN job — printable pages × the shop's configured
   * minutes-per-page rates — shown as "Ready in ~N min" in the summary
   * rail and on the review step. Not a queue estimate (the landing page
   * already shows that); this answers "how long will MY print take".
   *
   * Computed per file, split by colour mode, so mixed jobs use the exact
   * colour/B&W page counts instead of the lib's average-rate fallback.
   * Copies are folded in; skipped pages never hit the printer. Returns
   * null (line hidden) when the shop hasn't configured rates (both 0 /
   * absent — the shopkeeper's opt-out) or nothing is printable yet. */
  const waitEstimateMinutes = useMemo(() => {
    const bwRate = shop.minutesPerPageBw ?? 0;
    const colorRate = shop.minutesPerPageColor ?? 0;
    let total = 0;
    let estimable = false;
    for (const f of readyFiles) {
      const pageCount = f.pageCount ?? 0;
      if (pageCount <= 0) continue;
      const copies = Math.max(1, f.settings.copies);
      const printable = Math.max(0, pageCount - f.settings.skipPages.length);
      if (printable <= 0) continue;
      const colourCount = f.settings.mode === 'colour'
        ? printable
        : f.settings.mode === 'mixed'
          ? Math.min(f.settings.colourPages.length, printable)
          : 0;
      const colourMin = estimateWaitMinutes({
        pages: colourCount * copies,
        colorMode: 'color',
        minutesPerPageBw: bwRate,
        minutesPerPageColor: colorRate,
      });
      const bwMin = estimateWaitMinutes({
        pages: (printable - colourCount) * copies,
        colorMode: 'bw',
        minutesPerPageBw: bwRate,
        minutesPerPageColor: colorRate,
      });
      if (colourMin != null) { total += colourMin; estimable = true; }
      if (bwMin != null) { total += bwMin; estimable = true; }
    }
    return estimable ? total : null;
  }, [readyFiles, shop.minutesPerPageBw, shop.minutesPerPageColor]);

  /* ── Upload one file via the chunked protocol ───────────────────────── */
  const uploadOne = useCallback(async (file: globalThis.File, existingOrderId?: string, existingOrderToken?: string) => {
    const tempFileId = tempId();
    const initial: StudioFile = {
      id: tempFileId, fileId: null, uploadId: null,
      name: file.name, mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size, progress: 0, status: 'uploading',
      thumbnails: [], colorSuggestion: null,
      settings: { ...DEFAULT_SETTINGS, paperSize: shop.paperSizes[0] ?? 'A4' },
    };
    setFiles((fs) => [...fs, initial]);

    const aborter = new AbortController();
    abortersRef.current.set(tempFileId, aborter);

    try {
      // 1. Init
      const init = await startUpload(shop.slug, { name: file.name, type: file.type, size: file.size }, existingOrderId, existingOrderToken);
      // S-6: every follow-up upload call re-verifies this token server-side.
      const uploadToken = existingOrderToken ?? init.orderToken;
      if (aborter.signal.aborted) { await cancelUpload(shop.slug, init.uploadId, uploadToken).catch(() => {}); return; }
      // Capture the order credentials created by init.
      if (!existingOrderId && init.orderId) { setOrderId(init.orderId); setOrderToken(init.orderToken); }
      setFiles((fs) => fs.map((f) => f.id === tempFileId ? { ...f, fileId: init.fileId, uploadId: init.uploadId } : f));

      // 2. Upload chunks
      const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
      const uploadChunkByIndex = async (index: number) => {
        const start = index * CHUNK_SIZE;
        const end = Math.min(start + CHUNK_SIZE, file.size);
        const chunk = file.slice(start, end);
        await retryWithBackoff(() => uploadChunk(shop.slug, init.uploadId, index, chunk, uploadToken));
        setFiles((fs) => fs.map((f) => f.id === tempFileId ? { ...f, progress: Math.round((end / file.size) * 100) } : f));
      };
      for (let index = 0; index < totalChunks; index++) {
        if (aborter.signal.aborted) { await cancelUpload(shop.slug, init.uploadId, uploadToken).catch(() => {}); return; }
        await uploadChunkByIndex(index);
      }

      // 3. Complete → triggers server-side page-count + thumbnail extraction.
      // Defect-1 fix (Feature 6): on UPLOAD_INCOMPLETE (a chunk was lost in
      // transit despite retries), RESUME instead of failing the whole
      // upload: query GET /status for the missing chunk indices, re-upload
      // just those, and retry complete once. Previously a single lost
      // chunk nuked the entire upload — the customer had to re-add the
      // file from scratch. The dead-code `uploadStatus` API is now used.
      setFiles((fs) => fs.map((f) => f.id === tempFileId ? { ...f, status: 'converting', progress: 100 } : f));
      try {
        await completeUpload(shop.slug, init.uploadId, uploadToken);
      } catch (completeErr) {
        const code = (completeErr as Error & { code?: string }).code;
        if (code !== 'UPLOAD_INCOMPLETE') throw completeErr;
        const status = await uploadStatus(shop.slug, init.uploadId, uploadToken);
        if (!status || status.status !== 'active' || status.complete) throw completeErr;
        const missing = status.missingChunks ?? [];
        if (missing.length === 0) throw completeErr;
        for (const index of missing) {
          if (aborter.signal.aborted) return;
          await uploadChunkByIndex(index);
        }
        await completeUpload(shop.slug, init.uploadId, uploadToken); // one resume attempt, then surface
      }

      // 4. Poll for readiness (page count + thumbnails)
      const startedAt = Date.now();
      const poll = async () => {
        if (aborter.signal.aborted) return;
        const status = await pollFile(shop.slug, init.fileId, init.orderToken);
        if (!status) { schedulePoll(); return; }
        if (status.status === 'ready' || status.status === 'processed') {
          setFiles((fs) => fs.map((f) => f.id === tempFileId ? {
            ...f, status: 'ready', pageCount: status.pageCount,
            pageWidthPt: status.pageWidthPt, pageHeightPt: status.pageHeightPt,
            thumbnails: status.thumbnails ?? [], colorSuggestion: status.colorSuggestion,
          } : f));
          return;
        }
        if (status.failReason || status.status === 'failed') {
          setFiles((fs) => fs.map((f) => f.id === tempFileId ? { ...f, status: 'failed', failReason: status.failReason ?? 'Processing failed' } : f));
          return;
        }
        if (Date.now() - startedAt > POLL_MAX_MS) {
          setFiles((fs) => fs.map((f) => f.id === tempFileId ? { ...f, status: 'failed', failReason: 'Processing timed out — please try again' } : f));
          return;
        }
        schedulePoll();
      };
      const schedulePoll = () => {
        if (aborter.signal.aborted) return;
        pollTimersRef.current.set(tempFileId, setTimeout(poll, POLL_INTERVAL_MS));
      };
      schedulePoll();
    } catch (err) {
      if (aborter.signal.aborted) return;
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setFiles((fs) => fs.map((f) => f.id === tempFileId ? { ...f, status: 'failed', failReason: msg } : f));
    } finally {
      abortersRef.current.delete(tempFileId);
    }
  }, [shop.slug, shop.paperSizes]);

  /* ── Retry a failed upload ──────────────────────────────────────────── */
  const retryUpload = useCallback((fileId: string) => {
    const file = files.find((f) => f.id === fileId);
    if (!file) return;
    // Re-create a File object — we can't, so we re-init from the stored metadata.
    // The original File object isn't retained; the customer must re-pick.
    // Instead, remove the failed entry and let them re-add.
    setFiles((fs) => fs.filter((f) => f.id !== fileId));
  }, [files]);

  /* ── Remove a file: immediate state removal + a genuine 5s undo window
     (motion pattern 13). The irreversible parts (abort in-flight chunks,
     server-side delete, poll-timer teardown) are DEFERRED until the
     window expires, so an Undo is a true no-op — nothing but the list
     re-render ever happened. One window at a time; a second removal
     finalizes the first immediately. Unmounting the studio with a window
     open finalizes it (the removal was already user-confirmed). */
  const finalizeFileRemoval = useCallback((file: StudioFile) => {
    const aborter = abortersRef.current.get(file.id);
    if (aborter) { aborter.abort(); abortersRef.current.delete(file.id); }
    // S-6: server-side ownership check — the cancel is a no-op without a
    // valid token, and a failed .catch keeps the local removal working.
    if (file.uploadId) void cancelUpload(shop.slug, file.uploadId, orderToken ?? '').catch(() => {});
    const timer = pollTimersRef.current.get(file.id);
    if (timer) { clearTimeout(timer); pollTimersRef.current.delete(file.id); }
  }, [shop.slug, orderToken]);

  const fileRemoval = useUndoableRemove<StudioFile>({
    windowMs: 5000,
    resolve: (id) => {
      const index = files.findIndex((f) => f.id === id);
      if (index < 0) return undefined;
      return { item: files[index], index };
    },
    onHide: (id) => setFiles((fs) => fs.filter((f) => f.id !== id)),
    onRestore: (item, index) => setFiles((fs) => {
      const next = [...fs];
      next.splice(Math.min(index, next.length), 0, item);
      return next;
    }),
    onCommit: (item) => finalizeFileRemoval(item),
  });

  /* Direction for step transitions (motion pattern 09): forward when
     moving to a later step. Computed against the PREVIOUS step held in a
     ref — the ref is updated in an effect AFTER render, so the render
     that changes `step` still compares against the old value. Rapid
     back-and-forth always resolves to the correct direction. */
  const lastStepRef = useRef<StudioStep>(step);
  const stepDirection: 1 | -1 =
    STEP_ORDER.indexOf(step) >= STEP_ORDER.indexOf(lastStepRef.current) ? 1 : -1;
  useEffect(() => { lastStepRef.current = step; }, [step]);

  /* ── Add files (from the picker / dropzone) ─────────────────────────── */
  const addFiles = useCallback((picked: FileList | File[]) => {
    const arr = Array.from(picked);
    setError(null);
    const totalSize = files.reduce((s, f) => s + f.sizeBytes, 0);
    for (const file of arr) {
      if (file.size > MAX_FILE_BYTES) {
        setError(`${file.name} is too large. Maximum file size is 50 MB.`);
        continue;
      }
      if (totalSize + file.size > MAX_ORDER_BYTES) {
        setError('Total order size would exceed 200 MB. Remove a file or upload a smaller one.');
        break;
      }
      // Duplicate detection by name + size
      if (files.some((f) => f.name === file.name && f.sizeBytes === file.size)) {
        setError(`${file.name} is already added.`);
        continue;
      }
      void uploadOne(file, orderId ?? undefined, orderToken ?? undefined);
    }
  }, [files, orderId, orderToken, uploadOne]);

  /* ── Patch a file's settings ────────────────────────────────────────── */
  const patchFile = useCallback((id: string, patch: Partial<StudioFile>) => {
    setFiles((fs) => fs.map((f) => f.id === id ? { ...f, ...patch } : f));
  }, []);
  const patchSettings = useCallback((id: string, patch: Partial<PrintSettings>) => {
    setFiles((fs) => fs.map((f) => f.id === id ? { ...f, settings: { ...f.settings, ...patch } } : f));
  }, []);

  /* ── Apply settings to all files ────────────────────────────────────── */
  const applyToAll = useCallback((settings: Partial<PrintSettings>) => {
    setFiles((fs) => fs.map((f) => f.id ? { ...f, settings: { ...f.settings, ...settings } } : f));
  }, []);

  /* ── Toggle an order-level add-on (multi-select). Add-ons are ORDER-wide
     (never per-file), so the selection lives here — the print-settings step
     renders the picker from shop.addons and reports toggles upward.
     Selection is capped at 10: the quote API's Zod schema rejects more
     (addonIds .max(10)), so an 11th pick is ignored rather than letting
     every debounced quote request fail validation. */
  const toggleAddon = useCallback((id: string) => {
    setAddonIds((ids) => {
      if (ids.includes(id)) return ids.filter((x) => x !== id);
      if (ids.length >= 10) return ids;
      return [...ids, id];
    });
  }, []);

  /* ── Debounced quote refresh ────────────────────────────────────────── */
  const quoteKey = useMemo(() => {
    // Add-ons change the quote too (order-level charges) — the sorted ID
    // list joins the file key so toggling one re-triggers the debounced
    // refresh, exactly like a per-file settings change does.
    const filesKey = readyFiles.map((f) => `${f.fileId}:${f.settings.mode}:${f.settings.copies}:${f.settings.sides}:${f.settings.paperSize}:${f.settings.colourPages.length}:${f.settings.skipPages.length}`).join('|');
    return `${filesKey}#${[...addonIds].sort().join(',')}`;
  }, [readyFiles, addonIds]);

  useEffect(() => {
    if (readyFiles.length === 0) { setQuote(null); return; }
    if (quoteTimerRef.current) clearTimeout(quoteTimerRef.current);
    if (quoteAbortRef.current) quoteAbortRef.current.abort();
    setQuoting(true);
    const controller = new AbortController();
    quoteAbortRef.current = controller;
    quoteTimerRef.current = setTimeout(async () => {
      try {
        const q = await fetchQuote(shop.slug, readyFiles.map((f) => ({ fileId: f.fileId!, pageCount: f.pageCount!, settings: f.settings })), addonIds);
        if (!controller.signal.aborted) { setQuote(q); setError(null); }
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not price the order');
      } finally {
        if (quoteAbortRef.current === controller) { setQuoting(false); quoteAbortRef.current = null; }
      }
    }, QUOTE_DEBOUNCE_MS);
    return () => {
      if (quoteTimerRef.current) clearTimeout(quoteTimerRef.current);
      if (quoteAbortRef.current) quoteAbortRef.current.abort();
    };
  }, [quoteKey, shop.slug]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Navigation guards ──────────────────────────────────────────────── */
  const canGoSettings = readyFiles.length > 0;
  const canGoPreview = readyFiles.length > 0 && readyFiles.every((f) => f.pageCount != null);
  const canGoPayment = readyFiles.length > 0 && quote != null && quote.totalPaise != null && customerPhone.replace(/\D/g, '').length === 10;

  /* ── Place order + submit payment ───────────────────────────────────── */
  const placeTheOrder = useCallback(async (): Promise<boolean> => {
    if (!orderId || !orderToken) { setError('Session expired. Please re-add your files.'); return false; }
    if (placing) return false; // prevent double-place
    // Defensive phone validation — the proceed button is disabled when the
    // phone is invalid, but this guard prevents a race condition where the
    // phone state changes between the click and the API call. Without this,
    // an invalid phone reaches the server → ZodError → 'Invalid request'.
    const phoneDigits = customerPhone.replace(/\D/g, '');
    if (phoneDigits.length !== 10) {
      setError('Enter a valid 10-digit mobile number to continue.');
      return false;
    }
    setError(null);
    setPricesChanged(null);
    setPlacing(true);
    try {
      // Sync specs for every ready file
      for (const f of readyFiles) {
        await saveSpec(shop.slug, { orderId, orderToken, fileId: f.fileId!, pageCount: f.pageCount!, settings: f.settings });
      }
      const result = await placeOrder(shop.slug, {
        orderId, orderToken, addonIds,
        customerName: customerName || null,
        customerPhone: customerPhone.replace(/\D/g, '') || null,
        note: note || null,
        clientTotalPaise: quote?.totalPaise ?? null,
        authToken: api.ready && api.role === 'customer' ? api.token : null,
      });
      if (!result.ok) {
        if (result.code === 'PRICES_CHANGED') {
          setPricesChanged(result.newTotal);
          setError('Prices changed while you were ordering. The total has been updated — review and confirm again.');
          return false;
        }
        setError(result.message);
        return false;
      }
      setPlaced(result.data);
      setStep('payment');
      savePendingOrder({ ...result.data, shopSlug: shop.slug, shopName });
      try {
        saveRecentOrder({
          token: result.data.token, shopSlug: shop.slug, shopName,
          orderNumber: result.data.orderNumber, pickupCode: result.data.pickupCode,
          totalPaise: result.data.totalPaise, status: 'awaiting_payment',
          placedAt: new Date(result.data.placedAt).toISOString(),
        });
      } catch { /* ignore */ }
      clearDraft(shop.slug);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not place the order');
      return false;
    } finally {
      setPlacing(false);
    }
  }, [orderId, orderToken, readyFiles, shop.slug, shopName, customerName, customerPhone, note, addonIds, quote, api, placing]);

  const submitUtr = useCallback(async (utr: string): Promise<void> => {
    if (!placed || paymentSubmitting) return;
    setError(null);
    setPaymentSubmitting(true);
    try {
      const result = await submitPayment(placed.token, { method: 'upi', utr, declaredAmountPaise: placed.totalPaise });
      if (!result.ok) { setError(result.message ?? 'Could not submit the UTR'); return; }
      clearPendingOrder();
      setRejectReason(null);
      setPaymentStatus('submitted');
      setStep('confirmation');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit the UTR');
    } finally {
      setPaymentSubmitting(false);
    }
  }, [placed, paymentSubmitting]);

  const chooseCounter = useCallback(async (method: 'counter_cash' | 'counter_upi'): Promise<void> => {
    if (!placed || paymentSubmitting) return;
    setError(null);
    setPaymentSubmitting(true);
    try {
      const result = await submitPayment(placed.token, { method, declaredAmountPaise: placed.totalPaise });
      if (!result.ok) { setError(result.message ?? 'Could not submit'); return; }
      clearPendingOrder();
      setRejectReason(null);
      setPaymentStatus('submitted');
      setStep('confirmation');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit');
    } finally {
      setPaymentSubmitting(false);
    }
  }, [placed, paymentSubmitting]);

  /* ── Refresh payment status from /api/v1/o/[token] ──────────────────── */
  // Maps the orderTracking payload's `order.status` + `payment.status` onto
  // the studio's PaymentStatus union so StepConfirmation renders the right
  // card. Errors are surfaced as 'unknown' so the customer sees a technical
  // issue rather than a stuck "submitted" screen.
  const refreshPaymentStatus = useCallback(async () => {
    if (!placed) return;
    setRefreshingStatus(true);
    try {
      const res = await fetch(`/api/v1/o/${placed.token}`, { headers: { Accept: 'application/json' } });
      const body = (await res.json()) as {
        data?: {
          order: { status: string };
          payment?: { status: string; rejectReason?: string | null } | null;
        };
        error?: { message?: string };
      };
      if (!res.ok || !body.data) {
        setPaymentStatus('unknown');
        return;
      }
      const orderStatus = body.data.order.status;
      const payment = body.data.payment;
      const paymentState = payment?.status;
      if (orderStatus === 'cancelled') {
        setPaymentStatus('cancelled');
      } else if (paymentState === 'CONFIRMED' || orderStatus === 'paid' || orderStatus === 'ready' || orderStatus === 'printed' || orderStatus === 'collected' || orderStatus === 'paid_on_pickup') {
        setPaymentStatus('confirmed');
      } else if (paymentState === 'REJECTED') {
        setPaymentStatus('rejected');
        setRejectReason(payment?.rejectReason ?? null);
      } else {
        setPaymentStatus('submitted');
      }
    } catch {
      setPaymentStatus('unknown');
    } finally {
      setRefreshingStatus(false);
    }
  }, [placed]);

  /* ── Retry payment (rejected state) — drop back to the payment step ── */
  const retryPayment = useCallback(() => {
    setRejectReason(null);
    setStep('payment');
  }, []);

  /* ── When the confirmation step mounts, refresh once so the live status
      is shown immediately (the customer may have navigated here directly). */
  useEffect(() => {
    if (step === 'confirmation' && placed) {
      void refreshPaymentStatus();
    }
  }, [step, placed, refreshPaymentStatus]);

  /* ── UPI return detection: when the customer returns from the UPI app
      (visibilitychange → visible), check if a UPI launch was marked. If so,
      show a "Welcome back! Enter your UTR" banner on the payment step so the
      customer knows what to do next — the #1 checkout-stuck cause was
      customers paying via UPI but not entering the UTR. */
  useEffect(() => {
    if (step !== 'payment') return;
    const handler = () => {
      if (document.visibilityState === 'visible') {
        if (consumeUpiReturnFlag()) {
          setUpiReturned(true);
        }
      }
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, [step]);

  const upiIntentUrl = useMemo(() => {
    if (!placed || !shop.upiId) return null;
    return buildUpiIntentUrl({ payeeUpi: shop.upiId, payeeName: shopName, amountPaise: placed.totalPaise, orderShortId: placed.orderNumber });
  }, [placed, shop.upiId, shopName]);

  /* ── Render ─────────────────────────────────────────────────────────── */
  if (step === 'confirmation' && placed) {
    return (
      <div className="min-h-[100dvh] bg-[var(--ground)]">
        {/* Top progress bar — kept across all steps so the customer sees their place in the flow. */}
        <div className="sticky top-0 z-30 border-b border-[var(--hairline)] bg-[var(--surface)]/95 backdrop-blur">
          <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-4 py-3 sm:px-6">
            <StudioStepper current={step} />
            <button
              type="button"
              onClick={() => { if (confirm('Leave the print studio? Your uploaded files will be kept for this session.')) window.location.href = `/s/${shop.slug}`; }}
              className="hidden text-[14px] font-medium text-[var(--label-2)] hover:text-[var(--label)] sm:block"
            >
              Exit
            </button>
          </div>
        </div>
        {refreshingStatus && (
          <div className="mx-auto max-w-[1200px] px-4 pt-4 sm:px-6">
            <div className="rounded-[10px] border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2 text-[12px] text-[var(--label-2)]">
              Checking the latest status…
            </div>
          </div>
        )}
        <StepConfirmation
          placed={placed}
          shop={shop}
          shopName={shopName}
          paymentStatus={paymentStatus}
          rejectReason={rejectReason}
          onRetry={retryPayment}
          onRefresh={() => void refreshPaymentStatus()}
          token={placed.token}
        />
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[var(--ground)]">
      {/* Top progress bar */}
      <div className="sticky top-0 z-30 border-b border-[var(--hairline)] bg-[var(--surface)]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <StudioStepper current={step} />
          <button
            type="button"
            onClick={() => { if (confirm('Leave the print studio? Your uploaded files will be kept for this session.')) window.location.href = `/s/${shop.slug}`; }}
            className="hidden text-[14px] font-medium text-[var(--label-2)] hover:text-[var(--label)] sm:block"
          >
            Exit
          </button>
        </div>
      </div>

      {/* Main layout: content + sticky summary (desktop). On the payment
          step the studio summary collapses to a single column — StepPayment
          owns its own two-column layout (left: methods + UTR, right: sticky
          order summary + Pay button) so the customer never sees a duplicate
          rail. */}
      <div className={[
        'mx-auto max-w-[1200px] px-4 py-6 sm:px-6',
        step === 'payment' ? '' : 'grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]',
      ].join(' ')}>
        <div className="min-w-0">
          {error && (
            <div className="mb-4 rounded-[10px] border border-[var(--error)]/30 bg-[var(--coral-soft)] px-4 py-3 text-[14px] text-[var(--danger-text)]" role="alert">
              {error}
            </div>
          )}
          {/* Directional step transitions (motion pattern 09): the new step
              slides in from the direction of travel; the old step unmounts
              instantly so navigation is never blocked. Keyed remount — rapid
              switching just restarts from the correct state. */}
          <DirectionalSlide key={step} direction={stepDirection}>
          {step === 'upload' && (
            <StepUpload
              files={files}
              shop={shop}
              onAddFiles={addFiles}
              onRemove={fileRemoval.request}
              onRetry={retryUpload}
              onNext={() => setStep('settings')}
              canNext={canGoSettings}
              removal={fileRemoval.pending}
              onUndoRemoval={fileRemoval.undo}
              onDismissRemoval={fileRemoval.dismiss}
            />
          )}
          {step === 'settings' && (
            <StepPrintSettings
              files={files}
              shop={shop}
              selectedAddonIds={addonIds}
              onToggleAddon={toggleAddon}
              onPatchSettings={patchSettings}
              onApplyToAll={applyToAll}
              onBack={() => setStep('upload')}
              onNext={() => setStep('preview')}
              canNext={canGoPreview}
            />
          )}
          {step === 'preview' && (
            <StepPreview
              files={files}
              shop={shop}
              shopName={shopName}
              quote={quote}
              placing={placing}
              waitEstimateMinutes={waitEstimateMinutes}
              onBack={() => setStep('settings')}
              onProceed={() => { void placeTheOrder(); }}
              customerName={customerName}
              customerPhone={customerPhone}
              onCustomerName={setCustomerName}
              onCustomerPhone={setCustomerPhone}
              note={note}
              onNote={setNote}
            />
          )}
          {step === 'payment' && placed && (
            <StepPayment
              placed={placed}
              shop={shop}
              quote={quote}
              upiIntentUrl={upiIntentUrl}
              submitting={paymentSubmitting}
              upiReturned={upiReturned}
              onUpiLaunched={() => markUpiLaunched()}
              onSubmitUtr={(utr) => { void submitUtr(utr); }}
              onChooseCounter={(method) => { void chooseCounter(method); }}
              onBack={() => setStep('preview')}
            />
          )}
          {step === 'payment' && !placed && (
            <div className="rounded-[14px] border border-[var(--hairline)] bg-[var(--surface)] p-6 text-center">
              <p className="text-[15px] font-semibold text-[var(--label)]">Placing your order…</p>
              <button onClick={() => void placeTheOrder()} className="mt-4 inline-flex min-h-[44px] items-center rounded-[10px] bg-[var(--accent)] px-6 text-[14px] font-semibold text-white hover:bg-[var(--accent-press)]">
                Place order
              </button>
            </div>
          )}
          </DirectionalSlide>
        </div>

        {/* Sticky summary (desktop right rail). Hidden on the payment step
            — StepPayment renders its own right-rail summary card with the
            Pay button. */}
        {step !== 'payment' && (
          <aside className="hidden lg:block">
            <div className="sticky top-[72px]">
              <StudioSummary
                quote={quote}
                quoting={quoting}
                totalFiles={totalFiles}
                totalPages={totalPages}
                colourPages={colourPages}
                bwPages={bwPages}
                copies={readyFiles.reduce((s, f) => s + f.settings.copies, 0)}
                shop={shop}
                waitEstimateMinutes={waitEstimateMinutes}
              />
            </div>
          </aside>
        )}
      </div>

      {/* Mobile sticky bottom summary. Hidden on the payment + preview steps
          — StepPayment and StepPreview render their own safe-area-aware
          sticky Pay bars. */}
      {step !== 'payment' && step !== 'preview' && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--hairline)] bg-[var(--surface)] pb-[env(safe-area-inset-bottom)] lg:hidden">
          <MobileSummary
            quote={quote}
            quoting={quoting}
            totalPages={totalPages}
            totalFiles={totalFiles}
          />
        </div>
      )}
    </div>
  );
}

/* ── Mobile bottom summary (compact) ──────────────────────────────────── */
function MobileSummary({ quote, quoting, totalPages, totalFiles }: { quote: Quote | null; quoting: boolean; totalPages: number; totalFiles: number }) {
  return (
    <div className="flex items-center justify-between px-4 py-3">
      <div>
        <p className="text-[12px] font-medium text-[var(--label-2)]">
          {totalFiles} {totalFiles === 1 ? 'file' : 'files'} · {totalPages} pages
        </p>
        <p className="text-[18px] font-bold text-[var(--label)]">
          {quoting ? 'Calculating…' : quote ? formatRupees(quote.totalPaise) : '—'}
        </p>
      </div>
      {quote?.warnings && quote.warnings.length > 0 && (
        <span className="rounded-full bg-[var(--warning-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--warning)]">Estimate</span>
      )}
    </div>
  );
}
