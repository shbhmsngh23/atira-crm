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

function createPollingChannel(client: PostgrestClient<any>, name: string) {
  const listeners: Array<{ event: string; table: string; filter?: string; callback: (payload: RealtimePayload) => void; eventName: string }> = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = false;
  const snapshots = new Map<string, Map<string, any>>();
  const channel = {
    on(eventName: string, filter: { event?: string; table?: string; filter?: string; schema?: string }, callback: (payload: RealtimePayload) => void) {
      listeners.push({ event: filter?.event ?? "*", table: filter?.table ?? "", filter: filter?.filter, callback, eventName });
      return channel;
    },
    subscribe(callback?: (status: string) => void) {
      stopped = false;
      callback?.("SUBSCRIBED");
      if (!timer && listeners.some((listener) => listener.eventName === "postgres_changes")) {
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
    if (stopped) return;
    for (const listener of listeners) {
      if (listener.eventName !== "postgres_changes" || !listener.table) continue;
      try {
        let query = client.from(listener.table).select("*").limit(250);
        const match = listener.filter?.match(/^([\w.]+)=eq\.(.+)$/);
        if (match) query = query.eq(match[1], match[2]);
        const result = await query;
        if (result.error || !Array.isArray(result.data)) continue;
        const key = `${listener.table}:${listener.filter ?? ""}`;
        const hadSnapshot = snapshots.has(key);
        const previous = snapshots.get(key) ?? new Map<string, any>();
        const next = new Map<string, any>();
        for (const row of result.data) {
          const rowId = String(row.id ?? row.user_id ?? JSON.stringify(row));
          next.set(rowId, row);
          const old = previous.get(rowId);
          if (!old && hadSnapshot) {
            if (listener.event === "*" || listener.event === "INSERT") listener.callback({ eventType: "INSERT", new: row, old: {}, schema: "public", table: listener.table });
          } else if (JSON.stringify(old) !== JSON.stringify(row)) {
            if (listener.event === "*" || listener.event === "UPDATE") listener.callback({ eventType: "UPDATE", new: row, old, schema: "public", table: listener.table });
          }
        }
        for (const [rowId, old] of previous) {
          if (!next.has(rowId) && (listener.event === "*" || listener.event === "DELETE")) listener.callback({ eventType: "DELETE", new: {}, old, schema: "public", table: listener.table });
        }
        snapshots.set(key, next);
      } catch (error) {
        console.error(`[AWS realtime poll:${listener.table}]`, error);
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
      if (Date.now() - lastSessionCheck > 5 * 60 * 1000) {
        const sessionResponse = await fetch("/api/auth/session", { credentials: "same-origin", cache: "no-store" });
        lastSessionCheck = Date.now();
        if (!sessionResponse.ok || !(await sessionResponse.json()).user) {
          return new Response(JSON.stringify({ message: "Unauthorized", code: "401" }), { status: 401, headers: { "content-type": "application/json" } });
        }
      }
      return fetch(input, { ...init, credentials: "same-origin" });
    },
  });
  browserClient = Object.assign(db, {
    auth: createAuthClient(),
    channel: (name: string) => createPollingChannel(db, name),
    removeChannel: (channel: RealtimeChannel) => channel.unsubscribe(),
  }) as unknown as BackendClient;
  return browserClient;
}
