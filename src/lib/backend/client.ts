"use client";

import { PostgrestClient } from "@supabase/postgrest-js";
import type { RealtimeChannel, RealtimePayload, SupabaseClient } from "@/lib/backend/db-types";
import { createAuthClient } from "./auth-client";

type BackendClient = SupabaseClient & {
  auth: ReturnType<typeof createAuthClient>;
  channel: (name: string) => RealtimeChannel;
  removeChannel: (channel: RealtimeChannel) => Promise<string>;
};

let browserClient: BackendClient | undefined;
let lastSessionCheck = 0;
let checkingSession: Promise<boolean> | undefined;
function checkSession() {
  if (!checkingSession) {
    checkingSession = fetch("/api/auth/session", { credentials: "same-origin", cache: "no-store" })
      .then(async response => {
        const valid = response.ok && Boolean((await response.json()).user);
        if (valid) lastSessionCheck = Date.now();
        return valid;
      }).finally(() => { checkingSession = undefined; });
  }
  return checkingSession;
}

type Row = Record<string, unknown>;

export function createPollingChannel(client: PostgrestClient, name: string) {
  const listeners: Array<{ event: string; table: string; filter?: string; callback: (payload: RealtimePayload) => void; eventName: string }> = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = false;
  let polling = false;
  let onStatus: ((status: string) => void) | undefined;
  let connected: boolean | undefined;
  const snapshots = new Map<string, Map<string, Row>>();
  const channel = {
    on(eventName: string, filter: { event?: string; table?: string; filter?: string; schema?: string }, callback: (payload: RealtimePayload) => void) {
      listeners.push({ event: filter?.event ?? "*", table: filter?.table ?? "", filter: filter?.filter, callback, eventName });
      return channel;
    },
    subscribe(callback?: (status: string) => void) {
      stopped = false;
      onStatus = callback;
      if (!timer && listeners.some((listener) => listener.eventName === "postgres_changes")) {
        void poll();
        timer = setInterval(() => void poll(), 5000);
      }
      return channel;
    },
    async unsubscribe() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = undefined;
      return "ok";
    },
    async track() {
      return "ok";
    },
    presenceState(): Record<string, unknown[]> {
      return {};
    },
    topic: name,
  };

  async function poll() {
    if (stopped || polling) return;
    polling = true;
    let healthy = true;
    // Listeners for INSERT/UPDATE/DELETE on one table need the same before
    // and after images. Advancing the cursor per listener loses events.
    const groups = new Map<string, typeof listeners>();
    for (const listener of listeners) {
      if (listener.eventName !== "postgres_changes" || !listener.table) continue;
      const key = JSON.stringify([listener.table, listener.filter]);
      const group = groups.get(key) ?? [];
      group.push(listener);
      groups.set(key, group);
    }
    try {
      for (const [key, group] of groups) {
        const { table, filter } = group[0];
        try {
          const joinContact = name === "inbox-realtime" && table === "conversations";
          const alertFields = name === "browser-notifications" && table === "messages"
            ? "id,conversation_id,sender_type,status,content_type,content_text,created_at" : "*";
          let query = client.from(table).select(joinContact ? "*,contact:contacts(id,name,avatar_url,phone,wa_username,wa_user_id)" : alertFields).limit(250);
          const match = filter?.match(/^([\w.]+)=eq\.(.+)$/);
          if (match) query = query.eq(match[1], match[2]);
          // Postgres does not guarantee order. An unordered limit can freeze a
          // busy inbox permanently on its first 250 messages.
          if (table === "messages" || table === "notifications" || table === "conversations") {
            query = query.order(table === "conversations" ? "updated_at" : "created_at", { ascending: false })
              .order("id", { ascending: false });
          }
          const result = await query.overrideTypes<Row[], {merge: false}>();
          if (stopped) return;
          if (result.error || !Array.isArray(result.data)) { healthy = false; continue; }
          const previous = snapshots.get(key);
          const next = new Map<string, Row>();
          const emit = (eventType: RealtimePayload["eventType"], current: Row, old: Row) => {
            for (const listener of group) {
              if (listener.event === "*" || listener.event === eventType)
                listener.callback({ eventType, new: current, old, schema: "public", table });
            }
          };
          for (const row of [...result.data].reverse()) {
            const id = String(row.id ?? row.user_id ?? JSON.stringify(row));
            next.set(id, row);
            if (!previous) continue;
            const old = previous.get(id);
            if (!old) emit("INSERT", row, {});
            else if (JSON.stringify(old) !== JSON.stringify(row)) emit("UPDATE", row, old);
          }
          // Leaving a full window is not evidence of deletion.
          if (previous && result.data.length < 250) {
            for (const [id, old] of previous) if (!next.has(id)) emit("DELETE", {}, old);
          }
          snapshots.set(key, next);
        } catch {
          healthy = false;
        }
      }
    } finally {
      polling = false;
      if (!stopped && connected !== healthy) {
        connected = healthy;
        onStatus?.(healthy ? "SUBSCRIBED" : "CHANNEL_ERROR");
      }
    }
  }

  return channel;
}

export function createClient() {
  if (browserClient) return browserClient;
  const endpoint = `${typeof window === "undefined" ? "http://localhost:3000" : window.location.origin}/api/db`;
  const db = new PostgrestClient(endpoint, {
    headers: { apikey: "atira-crm" },
    fetch: async (input, init) => {
      if (Date.now() - lastSessionCheck > 5 * 60 * 1000 && !await checkSession()) {
        return new Response(JSON.stringify({ message: "Unauthorized", code: "401" }), { status: 401, headers: { "content-type": "application/json" } });
      }
      const response = await fetch(input, { ...init, credentials: "same-origin" });
      if (response.status === 401) {
        lastSessionCheck = 0;
        if (["GET", "HEAD"].includes(init?.method ?? "GET") && await checkSession())
          return fetch(input, { ...init, credentials: "same-origin" });
      }
      return response;
    },
  });
  browserClient = Object.assign(db, {
    auth: createAuthClient(),
    channel: (name: string) => createPollingChannel(db, name),
    removeChannel: (channel: RealtimeChannel) => channel.unsubscribe(),
  }) as unknown as BackendClient;
  return browserClient;
}
