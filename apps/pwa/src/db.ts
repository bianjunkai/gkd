// 存储驱动：IndexedDB（独立命名空间 gkd-cognitive-p0）+ 内存驱动（测试用）。
// 同一端侧事务：transact 在一个事务里跨 store 更新（整体设计 §3 事件幂等）。

export type StoreName = 'drafts' | 'todos' | 'jars' | 'events' | 'commits';

export interface Driver {
  get<T>(store: StoreName, id: string): Promise<T | undefined>;
  put<T extends { id: string }>(store: StoreName, value: T): Promise<void>;
  delete(store: StoreName, id: string): Promise<void>;
  getAll<T>(store: StoreName): Promise<T[]>;
  transact<R>(stores: StoreName[], fn: (tx: Driver) => Promise<R>): Promise<R>;
}

export const DB_NAME = 'gkd-cognitive-p0';
export const DB_VERSION = 1;
const STORES: StoreName[] = ['drafts', 'todos', 'jars', 'events', 'commits'];

/** 内存驱动：测试与无 IndexedDB 环境的兜底。 */
export function memoryDriver(): Driver {
  const data = new Map<StoreName, Map<string, unknown>>();
  for (const s of STORES) data.set(s, new Map());
  const wrap = (): Driver => ({
    async get<T>(store: StoreName, id: string) {
      return data.get(store)!.get(id) as T | undefined;
    },
    async put<T extends { id: string }>(store: StoreName, value: T) {
      data.get(store)!.set(value.id, structuredClone(value));
    },
    async delete(store: StoreName, id: string) {
      data.get(store)!.delete(id);
    },
    async getAll<T>(store: StoreName) {
      return [...data.get(store)!.values()] as T[];
    },
    async transact<R>(_stores: StoreName[], fn: (tx: Driver) => Promise<R>) {
      // 内存驱动天然同进程原子；不做嵌套 wrap，直接复用同一视图。
      return fn(wrap());
    },
  });
  return wrap();
}

/** IndexedDB 驱动。 */
export function idbDriver(): Driver {
  let dbp: Promise<IDBDatabase> | null = null;

  function open(): Promise<IDBDatabase> {
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          for (const s of STORES) {
            if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbp;
  }

  function requestAsPromise<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function single<T>(
    store: StoreName,
    mode: IDBTransactionMode,
    op: (os: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const db = await open();
    const tx = db.transaction(store, mode);
    return requestAsPromise(op(tx.objectStore(store)));
  }

  function txDriver(tx: IDBTransaction): Driver {
    const handles = new Map<StoreName, IDBObjectStore>();
    const os = (store: StoreName) => {
      let h = handles.get(store);
      if (!h) {
        h = tx.objectStore(store);
        handles.set(store, h);
      }
      return h;
    };
    return {
      async get<T>(store: StoreName, id: string) {
        return requestAsPromise(os(store).get(id) as IDBRequest<T | undefined>);
      },
      async put<T extends { id: string }>(store: StoreName, value: T) {
        await requestAsPromise(os(store).put(value));
      },
      async delete(store: StoreName, id: string) {
        await requestAsPromise(os(store).delete(id));
      },
      async getAll<T>(store: StoreName) {
        return requestAsPromise(os(store).getAll() as IDBRequest<T[]>);
      },
      async transact<R>(_stores: StoreName[], _fn: (tx: Driver) => Promise<R>): Promise<R> {
        throw new Error('transact 不支持嵌套');
      },
    };
  }

  return {
    get: <T>(store: StoreName, id: string) => single<T>(store, 'readonly', (os) => os.get(id)),
    put: async <T extends { id: string }>(store: StoreName, value: T) => {
      await single(store, 'readwrite', (os) => os.put(value));
    },
    delete: async (store: StoreName, id: string) => {
      await single(store, 'readwrite', (os) => os.delete(id));
    },
    getAll: <T>(store: StoreName) => single<T[]>(store, 'readonly', (os) => os.getAll()),
    async transact<R>(stores: StoreName[], fn: (tx: Driver) => Promise<R>): Promise<R> {
      const db = await open();
      const tx = db.transaction([...new Set(stores)], 'readwrite');
      const done = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error('事务中止'));
        tx.onerror = () => reject(tx.error ?? new Error('事务失败'));
      });
      const result = await fn(txDriver(tx));
      await done;
      return result;
    },
  };
}
