'use client';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { createClient } from '@/lib/backend/client';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';

type Policy = {
  enabled: boolean;
  current_ip: string | null;
  mask_numbers: boolean;
  allowed: string[];
};
export function WorkspaceAccess() {
  const { isOwner, accountId } = useAuth();
  const [policy, setPolicy] = useState<Policy>();
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!isOwner || !accountId) return;
    let active = true;
    async function load() {
      const { data, error } = await createClient().rpc(
        'read_workspace_access',
        { workspace: accountId }
      );
      if (!active) return;
      if (error || !data || !Array.isArray(data.allowed)) setFailed(true);
      else setPolicy(data);
    }
    void load().catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [accountId, isOwner]);
  if (!isOwner || !accountId) return null;
  if (failed)
    return (
      <p role="alert">
        Workspace access settings unavailable. Reload to retry.
      </p>
    );
  if (!policy) return <p role="status">Loading workspace access…</p>;
  async function save(form: FormData) {
    if (!policy?.enabled || saving) return;
    const networks = Array.from(
      new Set(
        String(form.get('networks'))
          .split(/[\s,]+/)
          .filter(Boolean)
      )
    );
    if (networks.length > 32)
      return toast.error('Use at most 32 addresses or networks.');
    const mask = form.has('mask');
    if (
      !window.confirm(
        networks.length
          ? 'Apply network restrictions to everyone, including owners? A change to your public IP could lock you out.'
          : 'Save settings and allow workspace access from any network?'
      )
    )
      return;
    setSaving(true);
    try {
      const { error } = await createClient().rpc('save_workspace_access', {
        workspace: accountId,
        mask,
        networks,
      });
      if (error) throw new Error();
      setPolicy({ ...policy, mask_numbers: mask, allowed: networks });
      toast.success('Workspace access saved');
    } catch {
      toast.error(
        'Check your IP addresses and CIDR ranges. Include your current public IP.'
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <form
      className="bg-card rounded-xl border p-5 text-sm"
      key={JSON.stringify(policy)}
      onSubmit={(e) => {
        e.preventDefault();
        void save(new FormData(e.currentTarget));
      }}
    >
      <h3 className="font-semibold">Workspace access</h3>
      <p className="text-muted-foreground mt-1">
        Owner controls for this workspace. Changes apply to new data requests.
        Previously downloaded data stays on devices.
      </p>
      {!policy.enabled && (
        <p role="alert" className="mt-3">
          The database access check must be enabled before saving.
        </p>
      )}
      <fieldset disabled={saving || !policy.enabled} className="mt-4 space-y-4">
        <label className="flex gap-2">
          <input
            type="checkbox"
            name="mask"
            defaultChecked={policy.mask_numbers}
          />
          Mask contact phone numbers for agents and viewers
        </label>
        <p className="text-muted-foreground text-xs">
          Masks phone fields and likely numbers in messages, notes, alerts and exports for agents and viewers. Also masks contact data in public API responses and outgoing event webhooks. Long numeric references may be hidden. Attachments and previously downloaded files are unchanged.
        </p>
        <label className="block">
          Allowed IP addresses and networks
          <textarea
            className="bg-background mt-2 block w-full rounded-md border p-3 font-mono"
            name="networks"
            rows={4}
            placeholder="Leave blank to allow all networks"
            defaultValue={policy.allowed.join('\n')}
            readOnly={!policy.current_ip}
          />
        </label>
        <p>
          Current public IP ·{' '}
          {policy.current_ip ?? 'Unavailable on this connection'}
        </p>
        <p className="text-muted-foreground text-xs">
          Add one IPv4, IPv6 or CIDR range per line. Include your current
          network. Applies to authenticated workspace database requests,
          including your own. Scheduled jobs and provider webhooks stay
          connected.
        </p>
        <Button
          type="submit"
          disabled={!policy.current_ip && policy.allowed.length > 0}
        >
          {saving ? 'Saving…' : 'Save workspace access'}
        </Button>
      </fieldset>
    </form>
  );
}
