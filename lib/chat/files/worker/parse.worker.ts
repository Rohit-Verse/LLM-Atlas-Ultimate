/// <reference lib="webworker" />

/**
 * Office files parsed off the main thread.
 *
 * A large workbook or a long Word document took seconds of synchronous unzip
 * and XML walking on the main thread, freezing the composer and any reply
 * streaming in at the time. Here it freezes nothing.
 */
import { parseBuffer, type OffThreadKind } from "../parse-core";

interface Job {
  id: number;
  kind: OffThreadKind;
  buffer: ArrayBuffer;
}

self.onmessage = async (e: MessageEvent<Job>) => {
  const { id, kind, buffer } = e.data;
  try {
    const text = await parseBuffer(kind, buffer);
    (self as unknown as Worker).postMessage({ id, text });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: (err as Error).message || "parse failed" });
  }
};
