// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sqlState = vi.hoisted(() => {
  const databaseInputs: Array<Uint8Array | undefined> = [];
  const db = {
    run: vi.fn(),
    export: vi.fn(() => new Uint8Array([9, 8, 7])),
    prepare: vi.fn(),
  };
  const Database = vi.fn(function Database(data?: Uint8Array) {
    databaseInputs.push(data);
    return db;
  });
  const initSqlJs = vi.fn(async () => ({ Database }));

  return { Database, databaseInputs, db, initSqlJs };
});

vi.mock('sql.js', () => ({
  default: sqlState.initSqlJs,
}));

import { WebAdapter } from '../web';

interface FakeOpenRequest {
  result: IDBDatabase;
  error: Error | null;
  onupgradeneeded: (() => void) | null;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
}

interface FakeReadRequest {
  result: Uint8Array | undefined;
  error: Error | null;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
}

interface FakeReadTransaction {
  error: Error | null;
  objectStore: ReturnType<typeof vi.fn>;
  oncomplete: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
}

const originalIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');

function installIndexedDbOpen(open: () => IDBOpenDBRequest): ReturnType<typeof vi.fn> {
  const openMock = vi.fn(open);
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: { open: openMock },
  });
  return openMock;
}

function installSuccessfulOpen(idb: IDBDatabase): ReturnType<typeof vi.fn> {
  return installIndexedDbOpen(() => {
    const request: FakeOpenRequest = {
      result: idb,
      error: null,
      onupgradeneeded: null,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => request.onsuccess?.());
    return request as unknown as IDBOpenDBRequest;
  });
}

function createReadTransaction(options: {
  result?: Uint8Array;
  requestError?: Error;
  transactionError?: Error;
}): FakeReadTransaction {
  const request: FakeReadRequest = {
    result: options.result,
    error: options.requestError ?? null,
    onsuccess: null,
    onerror: null,
  };
  const transaction: FakeReadTransaction = {
    error: options.transactionError ?? null,
    objectStore: vi.fn(() => ({
      get: vi.fn(() => {
        queueMicrotask(() => {
          if (options.requestError) {
            request.onerror?.();
            return;
          }

          request.onsuccess?.();
          if (options.transactionError) {
            transaction.onabort?.();
          } else {
            transaction.oncomplete?.();
          }
        });
        return request as unknown as IDBRequest<Uint8Array | undefined>;
      }),
    })),
    oncomplete: null,
    onerror: null,
    onabort: null,
  };

  return transaction;
}

function createIdb(transaction: FakeReadTransaction): {
  idb: IDBDatabase;
  close: ReturnType<typeof vi.fn>;
} {
  const close = vi.fn();
  const idb = {
    transaction: vi.fn(() => transaction),
    close,
  } as unknown as IDBDatabase;
  return { idb, close };
}

describe('WebAdapter.create IndexedDB loading', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sqlState.databaseInputs.length = 0;
  });

  afterEach(() => {
    if (originalIndexedDb) {
      Object.defineProperty(globalThis, 'indexedDB', originalIndexedDb);
    } else {
      Reflect.deleteProperty(globalThis, 'indexedDB');
    }
  });

  it('creates a new database only after a successful read finds no saved record', async () => {
    const transaction = createReadTransaction({});
    const { idb, close } = createIdb(transaction);
    installSuccessfulOpen(idb);

    await WebAdapter.create();

    expect(sqlState.databaseInputs).toEqual([undefined]);
    expect(close).toHaveBeenCalledOnce();
  });

  it('restores the saved database after the read transaction completes', async () => {
    const saved = new Uint8Array([1, 2, 3]);
    const transaction = createReadTransaction({ result: saved });
    const { idb, close } = createIdb(transaction);
    installSuccessfulOpen(idb);

    await WebAdapter.create();

    expect(sqlState.databaseInputs).toEqual([saved]);
    expect(close).toHaveBeenCalledOnce();
  });

  it('propagates an IndexedDB open failure without constructing an empty database', async () => {
    const failure = new Error('IndexedDB open failed');
    installIndexedDbOpen(() => {
      const request: FakeOpenRequest = {
        result: undefined as unknown as IDBDatabase,
        error: failure,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => request.onerror?.());
      return request as unknown as IDBOpenDBRequest;
    });

    await expect(WebAdapter.create()).rejects.toBe(failure);
    expect(sqlState.Database).not.toHaveBeenCalled();
  });

  it('propagates a transaction creation failure without constructing an empty database', async () => {
    const failure = new Error('IndexedDB transaction failed');
    const close = vi.fn();
    const idb = {
      transaction: vi.fn(() => {
        throw failure;
      }),
      close,
    } as unknown as IDBDatabase;
    installSuccessfulOpen(idb);

    await expect(WebAdapter.create()).rejects.toBe(failure);
    expect(sqlState.Database).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });

  it('propagates a record read failure without constructing an empty database', async () => {
    const failure = new Error('IndexedDB record read failed');
    const transaction = createReadTransaction({ requestError: failure });
    const { idb, close } = createIdb(transaction);
    installSuccessfulOpen(idb);

    await expect(WebAdapter.create()).rejects.toBe(failure);
    expect(sqlState.Database).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });

  it('propagates an abort after a successful request instead of accepting partial success', async () => {
    const failure = new Error('IndexedDB read transaction aborted');
    const transaction = createReadTransaction({ transactionError: failure });
    const { idb, close } = createIdb(transaction);
    installSuccessfulOpen(idb);

    await expect(WebAdapter.create()).rejects.toBe(failure);
    expect(sqlState.Database).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });

  it('closes IndexedDB after persist() and rejects when a write transaction aborts', async () => {
    const readTx = createReadTransaction({});
    const readIdb = createIdb(readTx);

    const writeError = new Error('QuotaExceededError');
    const writeReq = {
      error: null as Error | null,
      onerror: null as (() => void) | null,
    };
    const writeTx = {
      error: writeError as Error | null,
      objectStore: vi.fn(() => ({
        put: vi.fn(() => {
          queueMicrotask(() => {
            writeTx.onabort?.();
          });
          return writeReq;
        }),
      })),
      oncomplete: null as (() => void) | null,
      onerror: null as (() => void) | null,
      onabort: null as (() => void) | null,
    };
    const writeIdb = createIdb(writeTx as unknown as FakeReadTransaction);

    let openCount = 0;
    installIndexedDbOpen(() => {
      const targetIdb = openCount++ === 0 ? readIdb.idb : writeIdb.idb;
      const request: FakeOpenRequest = {
        result: targetIdb,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => request.onsuccess?.());
      return request as unknown as IDBOpenDBRequest;
    });

    const adapter = await WebAdapter.create();
    const outcome = await Promise.race([
      adapter.persist().then(
        () => 'resolved',
        (err) => err,
      ),
      new Promise((resolve) => setTimeout(() => resolve('timed-out'), 200)),
    ]);

    expect(outcome).toBe(writeError);
    expect(writeIdb.close).toHaveBeenCalledOnce();
  });

  it('frees the prepared statement when query() throws during step()', async () => {
    const readTx = createReadTransaction({});
    const { idb } = createIdb(readTx);
    installSuccessfulOpen(idb);

    const free = vi.fn();
    sqlState.db.prepare.mockReturnValueOnce({
      bind: vi.fn(),
      step: vi.fn(() => {
        throw new Error('sqlite step failure');
      }),
      getAsObject: vi.fn(),
      free,
    });

    const adapter = await WebAdapter.create();
    await expect(adapter.query('SELECT 1')).rejects.toThrow('sqlite step failure');
    expect(free).toHaveBeenCalledOnce();
  });

  it('keeps dirty=true when a write occurs while persist() is in flight', async () => {
    const readTx = createReadTransaction({});
    const readIdb = createIdb(readTx);

    let finishFirstWrite!: () => void;
    const writeTx = {
      error: null as Error | null,
      objectStore: vi.fn(() => ({
        put: vi.fn(() => {
          finishFirstWrite = () => writeTx.oncomplete?.();
          return { error: null, onerror: null };
        }),
      })),
      oncomplete: null as (() => void) | null,
      onerror: null as (() => void) | null,
      onabort: null as (() => void) | null,
    };
    const writeIdb = createIdb(writeTx as unknown as FakeReadTransaction);

    let openCount = 0;
    installIndexedDbOpen(() => {
      const targetIdb = openCount++ === 0 ? readIdb.idb : writeIdb.idb;
      const request: FakeOpenRequest = {
        result: targetIdb,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => request.onsuccess?.());
      return request as unknown as IDBOpenDBRequest;
    });

    sqlState.db.prepare.mockReturnValue({
      bind: vi.fn(),
      step: vi.fn(),
      free: vi.fn(),
    });
    (sqlState.db as unknown as { getRowsModified: ReturnType<typeof vi.fn> }).getRowsModified =
      vi.fn(() => 1);

    const adapter = await WebAdapter.create();
    const firstPersist = adapter.persist();
    // Wait until IndexedDB put is in flight.
    await new Promise((r) => setTimeout(r, 10));

    // A new write mutates SQLite while the first persist is still writing to IDB.
    await adapter.execute('INSERT INTO favorites VALUES (1, "now")');
    expect(adapter.dirty).toBe(true);

    // First persist finishes — dirty must remain true because the newer write wasn't in snapshot 1.
    finishFirstWrite();
    await firstPersist;
    expect(adapter.dirty).toBe(true);
  });
});
