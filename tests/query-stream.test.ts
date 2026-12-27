import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRateLimitedQueryStream, QueryResultStream } from '../app/lib/query-stream';

class MockQueryStream extends EventEmitter implements QueryResultStream {
  paused = false;
  destroyed = false;

  pause() {
    this.paused = true;
    return this;
  }

  resume() {
    this.paused = false;
    return this;
  }

  destroy() {
    this.destroyed = true;
    return this;
  }
}

async function readAllLines(stream: ReadableStream<Uint8Array>): Promise<any[]> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  return text
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}

test('streams rows as NDJSON with BigInt/JSON-string handling and releases (not discards) connection on end', async () => {
  const mockStream = new MockQueryStream();
  let releaseCount = 0;
  let discardCount = 0;

  const stream = createRateLimitedQueryStream({
    acquireStream: async () => ({
      queryStream: mockStream,
      release: () => {
        releaseCount++;
      },
      discard: () => {
        discardCount++;
      },
    }),
  });

  const reading = readAllLines(stream);
  await new Promise((r) => setTimeout(r, 10));

  mockStream.emit('data', { id: BigInt(42), meta: '{"ok":true}' });
  mockStream.emit('data', { id: 2, payload: '[1,2,3]' });
  mockStream.emit('end');

  const lines = await reading;
  assert.deepEqual(lines, [
    { id: '42', meta: { ok: true } },
    { id: 2, payload: [1, 2, 3] },
  ]);
  assert.equal(releaseCount, 1);
  assert.equal(discardCount, 0);
});

test('releases (not discards) connection once when queryStream emits an error', async () => {
  const mockStream = new MockQueryStream();
  let releaseCount = 0;
  let discardCount = 0;

  const stream = createRateLimitedQueryStream({
    acquireStream: async () => ({
      queryStream: mockStream,
      release: () => {
        releaseCount++;
      },
      discard: () => {
        discardCount++;
      },
    }),
  });

  const reading = readAllLines(stream);
  await new Promise((r) => setTimeout(r, 10));

  mockStream.emit('data', { id: 1 });
  mockStream.emit('error', new Error('ER_BAD_FIELD_ERROR: Unknown column'));

  const lines = await reading;
  assert.deepEqual(lines, [
    { id: 1 },
    { error: 'ER_BAD_FIELD_ERROR: Unknown column' },
  ]);
  assert.equal(releaseCount, 1);
  assert.equal(discardCount, 0);
});

test('emits error NDJSON and closes cleanly when acquireStream rejects', async () => {
  const stream = createRateLimitedQueryStream({
    acquireStream: async () => {
      throw new Error('Pool exhausted');
    },
  });

  const lines = await readAllLines(stream);
  assert.deepEqual(lines, [{ error: 'Pool exhausted' }]);
});

test('discards (not releases) connection, destroys queryStream, and clears timer on cancel', async () => {
  const mockStream = new MockQueryStream();
  let releaseCount = 0;
  let discardCount = 0;

  const stream = createRateLimitedQueryStream({
    rateLimit: 1,
    intervalMs: 80,
    acquireStream: async () => ({
      queryStream: mockStream,
      release: () => {
        releaseCount++;
      },
      discard: () => {
        discardCount++;
      },
    }),
  });

  const reader = stream.getReader();
  await new Promise((r) => setTimeout(r, 10));

  // Emit 2 rows: 1st consumes the single token, 2nd triggers pause + setTimeout
  mockStream.emit('data', { id: 1 });
  mockStream.emit('data', { id: 2 });

  const first = await reader.read();
  assert.equal(first.done, false);
  assert.equal(mockStream.paused, true);

  await reader.cancel();
  assert.equal(mockStream.destroyed, true);
  assert.equal(discardCount, 1);
  assert.equal(releaseCount, 0);

  // Wait past intervalMs to verify the cleared timer does not throw or resume
  await new Promise((r) => setTimeout(r, 110));
  assert.equal(mockStream.paused, true);
  assert.equal(discardCount, 1);
  assert.equal(releaseCount, 0);
});

test('falls back to release on cancel when discard is not provided (e.g. pg)', async () => {
  const mockStream = new MockQueryStream();
  let releaseCount = 0;

  const stream = createRateLimitedQueryStream({
    acquireStream: async () => ({
      queryStream: mockStream,
      release: () => {
        releaseCount++;
      },
    }),
  });

  const reader = stream.getReader();
  await new Promise((r) => setTimeout(r, 10));

  await reader.cancel();
  assert.equal(mockStream.destroyed, true);
  assert.equal(releaseCount, 1);
});

test('cleans up immediately and attaches error listener if cancelled while acquireStream is pending', async () => {
  const mockStream = new MockQueryStream();
  let releaseCount = 0;
  let discardCount = 0;
  let resolveAcquire!: (val: {
    queryStream: QueryResultStream;
    release: () => void;
    discard?: () => void;
  }) => void;

  const stream = createRateLimitedQueryStream({
    acquireStream: () =>
      new Promise((resolve) => {
        resolveAcquire = resolve;
      }),
  });

  const reader = stream.getReader();
  await reader.cancel();

  resolveAcquire({
    queryStream: mockStream,
    release: () => {
      releaseCount++;
    },
    discard: () => {
      discardCount++;
    },
  });

  await new Promise((r) => setTimeout(r, 10));
  assert.equal(mockStream.destroyed, true);
  assert.equal(discardCount, 1);
  assert.equal(releaseCount, 0);

  // Emitting a late error after destroy() must not throw an unhandled 'error' event
  assert.doesNotThrow(() => {
    mockStream.emit('error', new Error('late socket error'));
  });
});

test('error while rate-limited cancels pending timer and does not enqueue after close', async () => {
  const mockStream = new MockQueryStream();
  let releaseCount = 0;
  let discardCount = 0;

  const stream = createRateLimitedQueryStream({
    rateLimit: 1,
    intervalMs: 60,
    acquireStream: async () => ({
      queryStream: mockStream,
      release: () => {
        releaseCount++;
      },
      discard: () => {
        discardCount++;
      },
    }),
  });

  const reading = readAllLines(stream);
  await new Promise((r) => setTimeout(r, 10));

  mockStream.emit('data', { id: 1 });
  mockStream.emit('data', { id: 2 }); // queued in pendingRows with timer
  mockStream.emit('error', new Error('Connection lost'));

  const lines = await reading;
  assert.deepEqual(lines, [
    { id: 1 },
    { error: 'Connection lost' },
  ]);
  assert.equal(releaseCount, 1);
  assert.equal(discardCount, 0);

  // Wait past intervalMs to ensure no unhandled timer error occurs
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(releaseCount, 1);
  assert.equal(discardCount, 0);
});
