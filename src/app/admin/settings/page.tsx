'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  RefreshCw,
  AlertCircle,
  Settings as SettingsIcon,
  Plus,
} from 'lucide-react';
import { useApiClient } from '@/components/portal/use-api-client';
import {
  unwrap,
  type AdminSettingsResponse,
  type AdminSettingItem,
  type AdminSettingMutationResponse,
} from '@/components/portal/admin-types';
import { EmptyState } from '@/components/shared/empty-state';
import { PageHeader } from '@/components/shared/page-header';
import { TableSkeleton } from '@/components/shared/loading-skeleton';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

function formatDateTime(s: string | null | undefined): string {
  if (!s) return '—';
  try {
    return new Date(s).toLocaleString('en-IN', {
      year: 'numeric', month: 'short', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return s;
  }
}

/**
 * /admin/settings — platform settings stub (Phase D.5).
 *
 * A minimal key-value console over GET/PUT /api/v1/admin/settings — the
 * store Phase E gates the subscription catalogue on (feature flags such as
 * SUBSCRIPTIONS_ENABLED). Read is permission-gated `settings.read`, writes
 * `settings.write`; every write is audited server-side with before/after.
 *
 * Honest by construction: an empty table means NO settings exist yet — no
 * seeded defaults, no fabricated flags. Values render verbatim (parsing is
 * per-key at the consumption site), and this store must never hold secrets.
 */
export default function AdminSettingsPage() {
  const api = useApiClient();
  const [settings, setSettings] = useState<AdminSettingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Upsert form state (create OR overwrite — the key is the identity).
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.request<unknown>('GET', '/api/v1/admin/settings');
      setSettings(unwrap<AdminSettingsResponse>(res).settings ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (!api.ready || !api.token || api.role !== 'admin') return;
    void load();
  }, [api.ready, api.token, api.role, load]);

  async function handleUpsert(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaveError(null);
    setSavedKey(null);
    try {
      const res = await api.request<unknown>('PUT', '/api/v1/admin/settings', {
        body: { key: key.trim(), value },
      });
      unwrap<AdminSettingMutationResponse>(res);
      setSavedKey(key.trim());
      setKey('');
      setValue('');
      await load();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save setting');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Settings"
        description="Key-value platform configuration — feature flags (e.g. SUBSCRIPTIONS_ENABLED for Phase E), rollout switches. Never secrets."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={load}
            disabled={loading}
            className="min-h-[44px] gap-2"
          >
            <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      {error && (
        <Card className="border-danger-border bg-danger-soft">
          <CardContent className="flex items-start gap-3 p-4">
            <AlertCircle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden="true" />
            <div className="text-sm text-danger">
              <p className="font-semibold">Failed to load settings</p>
              <p className="mt-1 font-mono text-xs">{error}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Current settings — honest empty state when none exist */}
      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <SettingsIcon className="size-4 text-muted-foreground" aria-hidden="true" />
            Current settings
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            {settings.length} setting{settings.length === 1 ? '' : 's'} stored. Values are shown
            verbatim — each consumer parses its own keys.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-4">
              <TableSkeleton rows={4} cols={3} />
            </div>
          ) : settings.length === 0 ? (
            <EmptyState
              icon={<SettingsIcon className="size-6" aria-hidden="true" />}
              title="No platform settings yet"
              description="Nothing has been configured. Create a setting below — e.g. SUBSCRIPTIONS_ENABLED (the Phase E catalogue switch; the subscription seed normally creates it as 'true')."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Key</TableHead>
                    <TableHead>Value</TableHead>
                    <TableHead className="hidden sm:table-cell">Updated</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {settings.map((s) => (
                    <TableRow key={s.key}>
                      <TableCell>
                        <Badge variant="outline" className="max-w-72 truncate font-mono text-xs" title={s.key}>
                          {s.key}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <span className="block max-w-72 truncate font-mono text-sm" title={s.value}>
                          {s.value}
                        </span>
                      </TableCell>
                      <TableCell className="hidden text-xs tabular-nums text-muted-foreground sm:table-cell">
                        {formatDateTime(s.updatedAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create / update a setting — the minimal Phase D mutation surface
          (permission settings.write + audited before/after server-side) */}
      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Plus className="size-4 text-muted-foreground" aria-hidden="true" />
            Create or update a setting
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            The key is the identity: submitting an existing key overwrites its value (audited with
            the previous value). Keys are SCREAMING_SNAKE_CASE.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleUpsert} className="flex flex-col gap-4 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="setting-key">Key</Label>
              <Input
                id="setting-key"
                placeholder="SUBSCRIPTIONS_ENABLED"
                value={key}
                onChange={(e) => setKey(e.target.value.toUpperCase())}
                className="font-mono text-sm"
                required
                aria-describedby="setting-key-help"
              />
              <p id="setting-key-help" className="text-xs text-muted-foreground">
                e.g. SUBSCRIPTIONS_ENABLED, CAMPAIGNS_ENABLED
              </p>
            </div>
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="setting-value">Value</Label>
              <Input
                id="setting-value"
                placeholder="true / false / anything (parsed per key)"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="font-mono text-sm"
                required
              />
            </div>
            <Button type="submit" disabled={saving || loading} className="min-h-[44px] gap-2">
              <RefreshCw className={`size-4 ${saving ? 'animate-spin' : ''}`} aria-hidden="true" />
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </form>
          {saveError && (
            <p className="mt-3 flex items-start gap-2 text-sm text-danger" role="alert">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span className="font-mono text-xs">{saveError}</span>
            </p>
          )}
          {savedKey && (
            <p className="mt-3 text-sm text-success" role="status">
              Saved <code className="font-mono text-xs">{savedKey}</code>.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
