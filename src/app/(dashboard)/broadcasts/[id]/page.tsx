'use client';

import {CampaignReturns} from '@/components/broadcasts/returns'
import {duration,receiptTimes} from '@/lib/dashboard/receipt-times';
import {failureReasons,collectPages,inSegment,segmentLabels} from '@/lib/campaign-segments';
import { useRef,useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { createClient } from '@/lib/backend/client';
import { readyForDelivery } from '@/lib/whatsapp/broadcast-retry';
import { Broadcast, BroadcastRecipient, RecipientStatus } from '@/types';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  ArrowLeft,
  Loader2,
  Users,
  Send,
  CheckCheck,
  Eye,
  AlertCircle,
  MessageCircle,
  Filter,
  Download,
  ChevronDown,
  Trash2,
  PlayCircle,
  RotateCcw,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  getBroadcastStatus,
  getRecipientStatus,
} from '@/lib/broadcast-status';
import { useTranslations } from 'next-intl';

interface StatCardProps {
  label: string;
  value: number;
  total: number;
  icon: React.ReactNode;
  color: string;
}

function StatCard({ label, value, total, icon, color }: StatCardProps) {
  const pct = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between">
        <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${color}`}>
          {icon}
        </div>
        <span className="text-xs text-muted-foreground">{pct}%</span>
      </div>
      <p className="mt-3 text-2xl font-bold text-foreground">{value.toLocaleString()}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

interface FunnelStep {
  label: string;
  value: number;
  color: string;
}

/**
 * Pure-CSS funnel chart: decreasing-width rounded bars.
 * Width is relative to the largest step (typically Sent) so we
 * always render a full bar at the top and proportional tails.
 */
function FunnelChart({ steps }: { steps: FunnelStep[] }) {
  const max = Math.max(...steps.map((s) => s.value), 1);
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <h3 className="mb-4 text-sm font-medium text-foreground">Funnel</h3>
      <div className="space-y-2">
        {steps.map((step) => {
          const pctOfMax = Math.max(5, Math.round((step.value / max) * 100));
          const pctOfSent =
            steps[0].value > 0
              ? Math.round((step.value / steps[0].value) * 100)
              : 0;
          return (
            <div key={step.label} className="flex items-center gap-3">
              <span className="w-20 shrink-0 text-xs text-muted-foreground">
                {step.label}
              </span>
              <div className="relative h-7 flex-1 rounded-full bg-muted">
                <div
                  className={`h-7 rounded-full ${step.color} transition-[width] duration-500`}
                  style={{ width: `${pctOfMax}%` }}
                />
                <span className="absolute inset-0 flex items-center px-3 text-xs font-medium text-foreground">
                  {step.value.toLocaleString()}
                  <span className="ml-2 text-muted-foreground/80">
                    ({pctOfSent}%)
                  </span>
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const RECIPIENT_STATUSES: readonly RecipientStatus[] = [
  'pending',
  'sent',
  'delivered',
  'read',
  'replied',
  'failed',
];

/**
 * CSV export helper — RFC 4180 quoting. Quote every field so
 * commas/newlines/quotes round-trip cleanly.
 */
function toCsv(rows: string[][]): string {
  const escape = (raw: string) => {
    const v = /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
    return `"${v.replace(/"/g, '""')}"`;
  };
  return rows.map((r) => r.map(escape).join(',')).join('\n');
}

function downloadBlob(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** How often the page refreshes while a broadcast is sending. */
const SENDING_REFRESH_MS = 5000;

/**
 * No progress for this long means the server-side worker isn't moving
 * the broadcast. Comfortably above the worker's per-minute cadence.
 */
const STALLED_AFTER_MS = 10 * 60 * 1000;

export default function BroadcastDetailPage() {
  const params = useParams();
  const router = useRouter();
  const t = useTranslations('Broadcasts.detail');
  const tStatus = useTranslations('Broadcasts.status');
  const broadcastId = params.id as string;

  const [broadcast, setBroadcast] = useState<Broadcast | null>(null);
  const [recipients, setRecipients] = useState<BroadcastRecipient[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<RecipientStatus | 'all'>(
    'all',
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [resumingScope, setResumingScope] = useState<
    'pending' | 'failed' | null
  >(null);

  const [segment,setSegment]=useState('all')
  const [query,setQuery]=useState('')
  const [visible,setVisible]=useState(100)
  const running=useRef<string|null>(null)
  const fetchData = useCallback(async () => {
    if(running.current===broadcastId)return
    running.current=broadcastId
    try {
      const supabase = createClient();

      const { data: bc, error: bcError } = await supabase
        .from('broadcasts')
        .select('*')
        .eq('id', broadcastId)
        .single();

      if (bcError) throw bcError;
      const all=await collectPages(async(offset,size)=>{
        const {data,error}=await supabase.from('broadcast_recipients')
          .select('id,broadcast_id,contact_id,status,created_at,sent_at,delivered_at,read_at,replied_at,error_message,retry_count,retry_after,dispatch_started_at,whatsapp_message_id,contact:contacts(name,phone)')
          .eq('broadcast_id',broadcastId).order('created_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+size-1)
        if(error)throw error
        return (data??[]) as unknown as BroadcastRecipient[]
      })
      if(running.current!==broadcastId)return
      setBroadcast(bc)
      setRecipients(all)
      setError(null)
    } catch (err) {
      if(running.current!==broadcastId)return
      setError(err instanceof Error ? err.message : t('notFound'));
    } finally {
      if(running.current===broadcastId){running.current=null;setLoading(false)}
    }
  }, [broadcastId, t]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // While the server is sending, refresh so progress shows without a
  // reload. Stops once the broadcast settles.
  const isSending = broadcast?.status === 'sending';
  useEffect(() => {
    if (!isSending) return;
    const timer = setInterval(() => void fetchData(), SENDING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [isSending, fetchData]);

  const timing=useMemo(()=>receiptTimes(recipients),[recipients])
  const reasons=useMemo(()=>failureReasons(recipients),[recipients])
  const filteredRecipients = useMemo(()=>{
    const term=query.trim().toLowerCase()
    const now=Date.now()
    return recipients.filter(r=>(statusFilter==='all'||r.status===statusFilter)&&inSegment(r,segment,now)&&
      (!term||[r.contact?.name,r.contact?.phone,r.error_message].some(v=>v?.toLowerCase().includes(term))))
  },[query,recipients,statusFilter,segment])

  function handleExport() {
    if (!broadcast) return;
    const header = [
      t('table.contact'),
      t('table.phone'),
      t('table.status'),
      t('table.sent'),
      t('table.delivered'),
      t('table.read'),
      'Replied (UTC)', t('table.error'), 'Retries scheduled', 'Retry eligible (UTC)', 'Dispatch started (UTC)',
    ];
    const rows = filteredRecipients.map((r) => [
      r.contact?.name ?? '',
      r.contact?.phone ?? '',
      r.status,
      r.sent_at ?? '',
      r.delivered_at ?? '',
      r.read_at ?? '',
      r.replied_at ?? '',r.error_message ?? '', String(r.retry_count ?? 0),
      r.status === 'pending' && r.retry_count && r.retry_after ? new Date(r.retry_after).toISOString() : '',
      r.dispatch_started_at ? new Date(r.dispatch_started_at).toISOString() : '',
    ]);
    const csv = toCsv([header, ...rows]);
    const safeName = broadcast.name.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase();
    downloadBlob(`broadcast-${safeName}-${broadcastId.slice(0, 8)}.csv`, csv);
  }

  /**
   * Hand the leftovers to the server (issue #472).
   *
   * The wizard's send loop lives in the tab that started the campaign,
   * so navigating away strands the rest as 'pending' with the broadcast
   * stuck 'sending'. This is the recovery, and the same call retries
   * failed recipients.
   */
  async function handleResume(scope: 'pending' | 'failed') {
    if (scope === 'failed' && !window.confirm('Retry failed deliveries now? Check the failure reasons and recipient consent first. Previously accepted messages and uncertain deliveries are excluded.')) return;
    setResumingScope(scope);
    try {
      const res = await fetch(`/api/whatsapp/broadcast/${broadcastId}/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope }),
      });
      const payload = await res.json().catch(() => ({}));

      if (!res.ok) {
        toast.error(
          t('toastResumeFailed', {
            error: payload?.error || `HTTP ${res.status}`,
          }),
        );
        return;
      }

      toast.success(
        payload.remaining > 0
          ? t('toastResumeStartedCapped', {
              count: payload.resuming,
              remaining: payload.remaining,
            })
          : t('toastResumeStarted', { count: payload.resuming }),
      );
      // Delivery runs server-side after the 202, so the counts here are
      // a snapshot — reload to pick up the first of it.
      await fetchData();
    } catch (err) {
      toast.error(
        t('toastResumeFailed', {
          error: err instanceof Error ? err.message : 'Unknown error',
        }),
      );
    } finally {
      setResumingScope(null);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    const supabase = createClient();
    // broadcast_recipients cascades on broadcasts.id (migration 001), so a
    // single delete is sufficient — the aggregate trigger in migration 003
    // is defined on broadcast_recipients but fires only on its own row
    // changes, not on a cascaded drop of the parent row.
    const { error: delErr } = await supabase
      .from('broadcasts')
      .delete()
      .eq('id', broadcastId);
    setDeleting(false);
    if (delErr) {
      toast.error(t('toastFailedDelete', { error: delErr.message }));
      return;
    }
    toast.success(t('toastDeleted'));
    router.push('/broadcasts');
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (error || !broadcast) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2">
        <p className="text-sm text-red-400">{error ?? t('notFound')}</p>
        <Button variant="outline" onClick={() => router.push('/broadcasts')}>
          {t('backToBroadcasts')}
        </Button>
      </div>
    );
  }

  const status = getBroadcastStatus(broadcast.status);

  const now = Date.now();
  const optedOut = recipients.filter(r => r.error_message === 'Broadcast opt-out').length;
  const held = recipients.filter(r => r.dispatch_started_at && ['pending','failed'].includes(r.status)).length;
  const scheduledRetries = recipients.filter(r => r.status === 'pending' && r.retry_after && Date.parse(r.retry_after)>now);
  const pendingCount = recipients.filter((r) => r.status === 'pending' && readyForDelivery(r,now)).length;
  const retryableCount = recipients.filter((r) => r.status === 'failed' && readyForDelivery(r,now)).length;
  // The server-side worker bumps `updated_at` as it goes. A 'sending'
  // broadcast with recipients still pending and no progress for a while
  // has stopped (e.g. the scheduled worker isn't configured); name that
  // state and offer Resume rather than a permanently pulsing badge.
  const lastProgress = Date.parse(broadcast.updated_at ?? broadcast.created_at);
  const isStalled =
    broadcast.status === 'sending' &&
    pendingCount > 0 &&
    Date.now() - lastProgress > STALLED_AFTER_MS;
  const isSendingInBackground =
    broadcast.status === 'sending' && pendingCount > 0 && !isStalled;
  // Retrying failed recipients waits until this pass is over.
  const canRetryFailed =
    retryableCount > 0 && broadcast.status !== 'sending' && broadcast.status !== 'scheduled';

  const funnelSteps: FunnelStep[] = [
    { label: t('stats.sent'), value: broadcast.sent_count, color: 'bg-primary' },
    { label: t('stats.delivered'), value: broadcast.delivered_count, color: 'bg-teal-500' },
    { label: t('stats.read'), value: broadcast.read_count, color: 'bg-blue-500' },
    { label: t('stats.replied'), value: broadcast.replied_count, color: 'bg-indigo-500' },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-4">
          <Button
            variant="outline"
            size="icon"
            onClick={() => router.push('/broadcasts')}
            className="border-border"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold text-foreground">{broadcast.name}</h1>
              <span
                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${status.classes}`}
              >
                {tStatus(status.label)}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-3 text-sm text-muted-foreground">
              <span>{t('template', { name: broadcast.template_name })}</span>
              <span>-</span>
              <span>
                {t('createdAt', { date: new Date(broadcast.created_at).toLocaleDateString() })}
              </span>
            </div>
          </div>
        </div>

        {/* Delete — inline-confirm pattern matches the pipeline-settings
            "Delete Pipeline" flow. Mid-send broadcasts can't be deleted
            because orphaning in-flight Meta messages would leave the
            funnel inconsistent. */}
        {confirmDelete ? (
          <div className="flex items-center gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-sm">
            <span className="text-red-300">{t('deletePrompt')}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirmDelete(false)}
              disabled={deleting}
              className="h-7 border-border bg-transparent text-muted-foreground hover:bg-muted"
            >
              {t('cancel')}
            </Button>
            <Button
              size="sm"
              onClick={handleDelete}
              disabled={deleting}
              className="h-7 bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
            >
              {deleting ? t('deleting') : t('confirm')}
            </Button>
          </div>
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled={broadcast.status === 'sending'}
            onClick={() => setConfirmDelete(true)}
            title={
              broadcast.status === 'sending'
                ? t('cannotDeleteSending')
                : t('deleteHover')
            }
            className="border-red-500/30 bg-transparent text-red-400 hover:bg-red-500/10 disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {t('delete')}
          </Button>
        )}
      </div>

      {broadcast.status === 'scheduled' && broadcast.scheduled_at ? (
        <div className="rounded-xl border border-border bg-card p-4 text-sm">
          <p className="font-medium text-foreground">
            {t('scheduledFor', { date: new Date(broadcast.scheduled_at).toLocaleString() })}
          </p>
          <p className="mt-0.5 text-muted-foreground">{t('scheduledHint')}</p>
        </div>
      ) : null}

      {isSendingInBackground ? (
        <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-4 text-sm">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
          <div>
            <p className="font-medium text-foreground">
              {t('sendingInBackground', {
                done: recipients.length - pendingCount,
                total: recipients.length,
              })}
            </p>
            <p className="mt-0.5 text-muted-foreground">{t('sendingInBackgroundHint')}</p>
          </div>
        </div>
      ) : null}

      {optedOut > 0 && <p className="rounded-md border p-3 text-sm">{optedOut} excluded by broadcast opt-out. These recipients cannot be retried.</p>}
      {held > 0 && <p role="status" className="rounded-md border p-3 text-sm">{held} in progress or awaiting delivery confirmation. Retries are blocked until delivery is verified.</p>}
      {scheduledRetries.length > 0 && <p role="status" className="rounded-md border p-3 text-sm">
        {scheduledRetries.length} delayed by Meta. Next eligible retry at {new Date(Math.min(...scheduledRetries.map(r => Date.parse(r.retry_after!)))).toLocaleString()}. Up to three retries.
      </p>}
      {/* Resume / retry (issue #472). Only rendered when there is
          actually something outstanding. */}
      {(isStalled || canRetryFailed) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
          <div className="text-sm">
            <p className="font-medium text-foreground">
              {isStalled ? t('resumeStalledTitle') : t('resumeTitle')}
            </p>
            <p className="mt-0.5 text-muted-foreground">
              {isStalled
                ? t('resumeStalledHint', { count: pendingCount })
                : t('resumeHint', { count: retryableCount })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isStalled && (
              <Button
                size="sm"
                onClick={() => handleResume('pending')}
                disabled={resumingScope !== null}
              >
                {resumingScope === 'pending' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <PlayCircle className="h-3.5 w-3.5" />
                )}
                {t('resumePending', { count: pendingCount })}
              </Button>
            )}
            {canRetryFailed && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleResume('failed')}
                disabled={resumingScope !== null}
                className="border-border text-muted-foreground hover:bg-muted"
              >
                {resumingScope === 'failed' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" />
                )}
                {t('retryFailed', { count: retryableCount })}
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Stats — 6 cards: Total / Sent / Delivered / Read / Replied / Failed */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard
          label={t('stats.totalRecipients')}
          value={broadcast.total_recipients}
          total={broadcast.total_recipients}
          icon={<Users className="h-4 w-4" />}
          color="bg-muted text-muted-foreground"
        />
        <StatCard
          label={t('stats.sent')}
          value={broadcast.sent_count}
          total={broadcast.total_recipients}
          icon={<Send className="h-4 w-4" />}
          color="bg-primary/10 text-primary"
        />
        <StatCard
          label={t('stats.delivered')}
          value={broadcast.delivered_count}
          total={broadcast.total_recipients}
          icon={<CheckCheck className="h-4 w-4" />}
          color="bg-teal-500/10 text-teal-400"
        />
        <StatCard
          label={t('stats.read')}
          value={broadcast.read_count}
          total={broadcast.total_recipients}
          icon={<Eye className="h-4 w-4" />}
          color="bg-blue-500/10 text-blue-400"
        />
        <StatCard
          label={t('stats.replied')}
          value={broadcast.replied_count}
          total={broadcast.total_recipients}
          icon={<MessageCircle className="h-4 w-4" />}
          color="bg-indigo-500/10 text-indigo-400"
        />
        <StatCard
          label={t('stats.failed')}
          value={broadcast.failed_count}
          total={broadcast.total_recipients}
          icon={<AlertCircle className="h-4 w-4" />}
          color="bg-red-500/10 text-red-400"
        />
      </div>

      <FunnelChart steps={funnelSteps} />
      <CampaignReturns key={broadcast.id} campaign={broadcast}/>
      <section aria-label="Receipt timing" className="rounded-xl border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Time from send</h2>
          <Button type="button" variant="outline" size="sm" disabled={!timing.some(r=>r.n)}
            onClick={()=>downloadBlob('receipt-times-'+broadcastId+'.csv',toCsv([['Event','Recorded','Median seconds','90th percentile seconds','Within 1 hour'],...timing.map(r=>[r.label,String(r.n),String(r.median??''),String(r.p90??''),String(r.withinHour)])]))}>Export timing</Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {timing.map(r=><div key={r.label} className="space-y-1 rounded-lg bg-muted/40 p-3">
            <p className="text-xs text-muted-foreground">{r.label} · {r.n.toLocaleString()} recorded</p>
            <p className="text-lg font-medium tabular-nums">{duration(r.median)} <span className="text-xs text-muted-foreground">median</span></p>
            {r.n>0&&<p className="text-xs tabular-nums">90th percentile · {duration(r.p90)}<br/>{r.withinHour.toLocaleString()} within 1 hour</p>}
          </div>)}
        </div>
        <p className="text-xs text-muted-foreground">Whole campaign. Only recipients with a valid send time and a recorded event are counted for that event.</p>
      </section>

      {reasons.length>0&&<details className="rounded-xl border bg-card p-4 text-sm">
        <summary className="cursor-pointer font-medium">Delivery failure reasons</summary>
        <div className="my-3 max-h-56 overflow-auto">{reasons.map(([reason,count])=><div key={reason} className="flex justify-between gap-4 border-b py-2"><span className="break-all">{reason}</span><strong>{count}</strong></div>)}</div>
        <Button variant="outline" size="sm" onClick={()=>downloadBlob('failure-reasons-'+broadcastId+'.csv',toCsv([['Reason','Recipients'],...reasons.map(([reason,count])=>[reason,String(count)])]))}>Export failure reasons</Button>
      </details>}

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select aria-label="Recipient segment" className="rounded-md border bg-background p-2" value={segment} onChange={e=>{setSegment(e.target.value);setStatusFilter('all');setVisible(100)}}>
        {Object.entries(segmentLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
        <input className="min-w-0 flex-1 rounded-md border bg-background p-2" aria-label="Search recipients" placeholder="Search name, phone or error" value={query} onChange={e=>{setQuery(e.target.value);setVisible(100)}}/>
        <Button variant="outline" onClick={()=>void fetchData()}>Refresh results</Button>
        <span className="basis-full text-xs text-muted-foreground">CSV includes all matching recipients. Receipt filters use recorded events only. Retry actions apply to the whole campaign.</span>
      </div>
      {/* Recipients Table */}
      <div className="rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <h2 className="text-sm font-medium text-foreground">
            {statusFilter !== 'all'||segment!=='all'||query.trim()
              ? t('recipientsHeader', { filtered: filteredRecipients.length, total: recipients.length })
              : t('recipientsHeaderAll', { total: recipients.length })}
          </h2>
          <div className="flex items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="outline"
                    size="sm"
                    className="border-border text-muted-foreground hover:bg-muted"
                  />
                }
              >
                <Filter className="h-3.5 w-3.5" />
                {statusFilter === 'all'
                  ? t('allStatuses')
                  : tStatus(getRecipientStatus(statusFilter).label)}
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="border-border bg-popover">
                <DropdownMenuItem
                  onClick={() => setStatusFilter('all')}
                  className={
                    statusFilter === 'all' ? 'text-primary' : 'text-popover-foreground'
                  }
                >
                  {t('allStatuses')}
                </DropdownMenuItem>
                {RECIPIENT_STATUSES.map((s) => (
                  <DropdownMenuItem
                    key={s}
                    onClick={() => setStatusFilter(s)}
                    className={
                      statusFilter === s
                        ? 'text-primary'
                        : 'text-popover-foreground'
                    }
                  >
                    {tStatus(getRecipientStatus(s).label)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            <Button
              variant="outline"
              size="sm"
              onClick={handleExport}
              disabled={filteredRecipients.length === 0}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              <Download className="h-3.5 w-3.5" />
              {t('exportCsv')}
            </Button>
          </div>
        </div>

        {filteredRecipients.length === 0 ? (
          <div className="flex h-32 items-center justify-center">
            <p className="text-sm text-muted-foreground">
              {recipients.length === 0
                ? t('noRecipients')
                : t('noRecipientsFilter')}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-border hover:bg-transparent">
                  <TableHead className="text-muted-foreground">{t('table.contact')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('table.phone')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('table.status')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('table.sent')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('table.delivered')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('table.read')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('table.error')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRecipients.slice(0,visible).map((recipient) => {
                  const rStatus = getRecipientStatus(recipient.status);
                  return (
                    <TableRow key={recipient.id} className="border-border">
                      <TableCell className="font-medium text-foreground">
                        {recipient.contact?.name ?? 'Unknown'}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {recipient.contact?.phone ?? '-'}
                      </TableCell>
                      <TableCell>
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${rStatus.classes}`}
                        >
                          {tStatus(rStatus.label)}
                        </span>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {recipient.sent_at
                          ? new Date(recipient.sent_at).toLocaleString()
                          : '-'}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {recipient.delivered_at
                          ? new Date(recipient.delivered_at).toLocaleString()
                          : '-'}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {recipient.read_at
                          ? new Date(recipient.read_at).toLocaleString()
                          : '-'}
                      </TableCell>
                      <TableCell className="max-w-xs truncate text-xs text-red-400">
                        {recipient.error_message ?? '-'}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {visible<filteredRecipients.length&&<Button className="m-3" variant="outline" onClick={()=>setVisible(n=>n+100)}>Show more recipients</Button>}
          </div>
        )}
      </div>
    </div>
  );
}
