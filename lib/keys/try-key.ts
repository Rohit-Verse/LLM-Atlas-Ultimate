/**
 * Ask a provider whether it knows a key, before the key is kept.
 *
 * A wrong one that is saved only shows with the next message, as an error that
 * says nothing about the key.
 */
import type { ProviderId } from "@/lib/catalog/types";
import { USER_KEY_HEADER_PREFIX } from "@/lib/router/user-keys";

export interface KeyAnswer {
  ok: boolean;
  /** Why not. */
  error?: string;
  /** Nobody could be asked, so it may well be right. */
  unknown?: boolean;
}

export async function tryKey(provider: ProviderId, key: string): Promise<KeyAnswer> {
  try {
    const res = await fetch(`/api/v1/keys/test?provider=${provider}`, { method: "POST", headers: { [`${USER_KEY_HEADER_PREFIX}${provider}`]: key } });
    const said = (await res.json()) as { ok?: boolean; error?: string; unreachable?: boolean };
    if (said.ok) return { ok: true };
    return { ok: false, error: said.error ?? "This key was not accepted.", unknown: said.unreachable };
  } catch {
    return { ok: false, error: "It could not be checked: there is no connection.", unknown: true };
  }
}
