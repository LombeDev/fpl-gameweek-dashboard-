import { getStore } from "@netlify/blobs";

/** Key-value methods the rest of the code uses, backed by Netlify Blobs. */
export interface KvLike {
  get<T = unknown>(key: string, type?: "json" | "text"): Promise<T | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

function kv(): KvLike {
  const store = getStore({ name: "fpl", consistency: "strong" });
  return {
    async get(key, type) {
      if (type === "json") return ((await store.get(key, { type: "json" }).catch(() => null)) ?? null) as never;
      return ((await store.get(key).catch(() => null)) ?? null) as never;
    },
    async put(key, value) {
      await store.set(key, value);
    },
    async delete(key) {
      await store.delete(key);
    },
  };
}

/** Builds the environment the handlers expect: storage and the session secret. */
export function makeEnv(): { FPL_KV: KvLike; SECRET: string } {
  return { FPL_KV: kv(), SECRET: process.env.SECRET ?? "" };
}

// Replaces the Cloudflare Cache API throttle. It lives in memory, so each warm function instance
// keeps its own timer. A cold start may refresh a little sooner, which is harmless.
const lastRun = new Map<string, number>();

/** True at most once per `everyMs` for each key, and marks it as run. */
export async function due(key: string, everyMs: number): Promise<boolean> {
  const now = Date.now();
  const last = lastRun.get(key) ?? 0;
  if (now - last < everyMs) return false;
  lastRun.set(key, now);
  return true;
}
