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

test('streams rows as NDJSON with BigInt/JSON-string handling and releases connection once on end', async () => {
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
});

test('releases connection once when queryStream emits an error (MariaDB leak regression)', async () => {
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

test('destroys queryStream, clears pending rate-limit timer, and releases connection on cancel', async () => {
  const mockStream = new MockQueryStream();
  let releaseCount = 0;

  const stream = createRateLimitedQueryStream({
    rateLimit: 1,
    intervalMs: 80,
    acquireStream: async () => ({
      queryStream: mockStream,
      release: () => {
        releaseCount++;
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
  assert.equal(releaseCount, 1);

  // Wait past intervalMs to verify the cleared timer does not throw or resume
  await new Promise((r) => setTimeout(r, 110));
  assert.equal(mockStream.paused, true);
  assert.equal(releaseCount, 1);
});

test('cleans up immediately if cancelled while acquireStream is still pending', async () => {
  const mockStream = new MockQueryStream();
  let releaseCount = 0;
  let resolveAcquire!: (val: { queryStream: QueryResultStream; release: () => void }) => void;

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
  });

  await new Promise((r) => setTimeout(r, 10));
  assert.equal(mockStream.destroyed, true);
  assert.equal(releaseCount, 1);
});

test('error while rate-limited cancels pending timer and does not enqueue after close', async () => {
  const mockStream = new MockQueryStream();
  let releaseCount = 0;

  const stream = createRateLimitedQueryStream({
    rateLimit: 1,
    intervalMs: 60,
    acquireStream: async () => ({
      queryStream: mockStream,
      release: () => {
        releaseCount++;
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

  // Wait past intervalMs to ensure no unhandled timer error occurs
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(releaseCount, 1);
});
