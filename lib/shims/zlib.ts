/** The two functions of Node's `zlib` that the shell in Chat's terminal asks for (`next.config.mjs` puts this in its place). */
import { gunzipSync as gunzip, gzipSync as gzip } from "fflate";

type Level = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export const constants = { Z_BEST_SPEED: 1, Z_BEST_COMPRESSION: 9, Z_DEFAULT_COMPRESSION: -1, Z_NO_COMPRESSION: 0 };
export const gunzipSync = (data: Uint8Array): Uint8Array => gunzip(data);
export const gzipSync = (data: Uint8Array, options?: { level?: number }): Uint8Array => gzip(data, { level: Math.min(9, options?.level ?? 6) < 0 ? 6 : (Math.min(9, options?.level ?? 6) as Level) });
