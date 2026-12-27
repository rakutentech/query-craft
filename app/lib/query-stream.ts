export interface QueryResultStream {
  on(event: 'data', listener: (row: any) => void): this;
  on(event: 'end', listener: () => void): this;
  on(event: 'error', listener: (err: any) => void): this;
  pause(): any;
  resume(): any;
  destroy?: (error?: Error) => any;
}

export interface AcquiredQueryStream {
  queryStream: QueryResultStream;
  release: () => void;
  /**
   * Optional teardown callback used when the stream is cancelled mid-flight
   * (e.g. `conn.destroy()` for mysql2/mariadb to avoid returning a busy/paused
   * connection to the pool). Falls back to `release` if omitted.
   */
  discard?: () => void;
}

export interface RateLimitedQueryStreamOptions {
  acquireStream: () => Promise<AcquiredQueryStream>;
  rateLimit?: number;
  intervalMs?: number;
}

/**
 * Serializes BigInt values, Buffers, and JSON-formatted strings safely for NDJSON streaming.
 */
export function jsonBigIntReplacer(_key: string, value: any) {
  // Handle BigInt values
  if (typeof value === 'bigint') {
    return value.toString();
  }

  // Handle Buffer objects (common in MySQL for JSON columns)
  if (value && typeof value === 'object' && value.constructor && value.constructor.name === 'Buffer') {
    try {
      const str = value.toString('utf8');
      // Try to parse as JSON if it looks like JSON
      if ((str.startsWith('{') && str.endsWith('}')) || (str.startsWith('[') && str.endsWith(']'))) {
        return JSON.parse(str);
      }
      return str;
    } catch {
      return value.toString('utf8');
    }
  }

  // Handle MySQL JSON type (which might come as string)
  if (typeof value === 'string' && ((value.startsWith('{') && value.endsWith('}')) || (value.startsWith('[') && value.endsWith(']')))) {
    try {
      return JSON.parse(value);
    } catch {
      // If parsing fails, return as string
      return value;
    }
  }

  return value;
}

/**
 * Creates a rate-limited NDJSON ReadableStream over a database driver query stream,
 * ensuring the underlying stream is destroyed and the pooled connection is released
 * exactly once on completion, error, or client cancellation.
 */
export function createRateLimitedQueryStream({
  acquireStream,
  rateLimit = 100,
  intervalMs = 1000,
}: RateLimitedQueryStreamOptions): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const tokensPerInterval = rateLimit;
  let tokens = tokensPerInterval;
  let lastFill = Date.now();

  const pendingRows: any[] = [];
  let closed = false;
  let settled = false;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let activeQueryStream: QueryResultStream | null = null;
  let releaseFn: (() => void) | null = null;
  let discardFn: (() => void) | null = null;

  const safeRelease = () => {
    if (!settled && releaseFn) {
      settled = true;
      releaseFn();
    }
  };

  const safeDiscard = () => {
    const fn = discardFn ?? releaseFn;
    if (!settled && fn) {
      settled = true;
      fn();
    }
  };

  const clearPendingTimer = () => {
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  };

  const cleanup = () => {
    closed = true;
    clearPendingTimer();
    pendingRows.length = 0;
    if (activeQueryStream && typeof activeQueryStream.destroy === 'function') {
      try {
        activeQueryStream.destroy();
      } catch {
        // Ignore stream destroy errors during teardown
      }
    }
    safeDiscard();
  };

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        const { queryStream, release, discard } = await acquireStream();
        activeQueryStream = queryStream;
        releaseFn = release;
        discardFn = discard ?? null;

        // Attach error listener before checking `closed` so any late error emitted
        // after destroy() on a cancelled stream is safely handled.
        queryStream.on('error', (err: any) => {
          if (closed) return;
          closed = true;
          clearPendingTimer();
          pendingRows.length = 0;
          console.error("Error executing query:", err?.message ?? err);
          controller.enqueue(encoder.encode(JSON.stringify({ error: err?.message ?? String(err) }) + "\n"));
          controller.close();
          safeRelease();
        });

        // If the consumer cancelled while acquireStream() was awaiting, tear down immediately.
        if (closed) {
          cleanup();
          return;
        }

        queryStream.on('data', (row: any) => {
          if (closed) return;
          const now = Date.now();
          const elapsed = now - lastFill;

          if (tokens > 0) {
            tokens--;
            controller.enqueue(encoder.encode(JSON.stringify(row, jsonBigIntReplacer) + "\n"));
          } else {
            queryStream.pause();
            pendingRows.push(row);
            const delay = intervalMs - elapsed > 0 ? intervalMs - elapsed : 0;
            clearPendingTimer();
            pendingTimer = setTimeout(() => {
              pendingTimer = null;
              if (closed) return;
              tokens = tokensPerInterval;
              lastFill = Date.now();
              while (tokens > 0 && pendingRows.length > 0) {
                tokens--;
                const nextRow = pendingRows.shift();
                controller.enqueue(encoder.encode(JSON.stringify(nextRow, jsonBigIntReplacer) + "\n"));
              }
              queryStream.resume();
            }, delay);
          }
        });

        queryStream.on('end', () => {
          if (closed) return;
          closed = true;
          clearPendingTimer();
          while (pendingRows.length > 0) {
            controller.enqueue(encoder.encode(JSON.stringify(pendingRows.shift(), jsonBigIntReplacer) + "\n"));
          }
          controller.close();
          safeRelease();
        });
      } catch (err: any) {
        if (!closed) {
          closed = true;
          clearPendingTimer();
          pendingRows.length = 0;
          controller.enqueue(encoder.encode(JSON.stringify({ error: err?.message ?? String(err) }) + "\n"));
          controller.close();
        }
        safeRelease();
      }
    },
    cancel() {
      cleanup();
    },
  });
}
