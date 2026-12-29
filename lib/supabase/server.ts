// Server-only Supabase client. Uses the service-role key, which bypasses RLS —
// import ONLY from server code (API routes / server actions), never from a
// "use client" module. Returns null when persistence isn't configured.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

function url() {
  return process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
}

let saidSo = false;

/**
 * The key as it can be sent, or null.
 *
 * A key pasted with a line break round it still works. One with anything else
 * in it (the dots a dashboard shows for a hidden key, two settings in one box)
 * cannot even be put in a request. That counts as no database at all: Atlas
 * then keeps things the way it does without one, instead of failing each time.
 */
export function serviceKey(raw: string | undefined = process.env.SUPABASE_SERVICE_ROLE_KEY): string | null {
  const key = raw?.trim().replace(/^(["'])(.*)\1$/, "$2");
  if (!key) return null;
  if (/^[\w.-]+$/.test(key)) return key;
  if (!saidSo) console.error("SUPABASE_SERVICE_ROLE_KEY is not a key: copy it again from the Supabase dashboard.");
  saidSo = true;
  return null;
}

/** Long enough for the whole model list, short enough for somebody waiting. */
const READ_MS = 4_000;
const WRITE_MS = 15_000;

/**
 * One try, with an end to it.
 *
 * The client library tries a failed read three more times and waits 1, 2 and 4
 * seconds in between. A chat answer reads the database twice before it starts,
 * so with the database away every answer came 14 seconds late. Every caller
 * here has something to go on with, so the first failure is the answer. The
 * library tries again unless the error is called AbortError, or on 503 and 520.
 */
export const fetchOnce: typeof fetch = async (input, init) => {
  const reading = !init?.method || init.method === "GET" || init.method === "HEAD";
  const end = AbortSignal.timeout(reading ? READ_MS : WRITE_MS);
  try {
    const res = await fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, end]) : end });
    if (res.status !== 503 && res.status !== 520) return res;
    return new Response(await res.text(), { status: 502, headers: { "content-type": res.headers.get("content-type") ?? "text/plain" } });
  } catch (cause) {
    throw Object.assign(new Error("The database did not answer", { cause }), { name: "AbortError" });
  }
};

export function getSupabaseServer(): SupabaseClient | null {
  const u = url();
  const key = serviceKey();
  if (!u || !key) return null;
  return createClient(u, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetchOnce },
  });
}

export const isSupabaseServerConfigured = (): boolean => Boolean(url() && serviceKey());

/**
 * Request-scoped client that acts AS THE SIGNED-IN USER (anon key + their
 * session cookies), so RLS applies normally. This is the opposite of
 * `getSupabaseServer()` above — use that only for operator jobs like the
 * catalog sync that legitimately need to bypass RLS.
 *
 * `cookieStore` is Next's `await cookies()`, passed in so this module stays
 * usable from both route handlers and server components.
 */
export async function getSupabaseRouteClient(cookieStore: {
  getAll: () => { name: string; value: string }[];
  set: (name: string, value: string, options?: Record<string, unknown>) => void;
}): Promise<SupabaseClient | null> {
  const u = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!u || !anon) return null;
  const { createServerClient } = await import("@supabase/ssr");
  return createServerClient(u, anon, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) cookieStore.set(name, value, options);
        } catch {
          // Server Components can't set cookies; middleware handles the refresh.
        }
      },
    },
  });
}
