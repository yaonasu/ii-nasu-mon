import type { SyncMessage } from '../domain/types';

export const DEFAULT_DB_NAME = 'nasumon_generic_db';
export const DB_VERSION = 1;

export const STORE_QUESTION_SETS = 'questionSets';
export const STORE_ACTIVE_SESSION = 'activeSession';
export const STORE_HISTORY = 'history';
export const STORE_META = 'meta';

export const INDEX_SETS_BY_IMPORTED_AT = 'by_importedAt';
export const INDEX_HISTORY_BY_SET_ID = 'by_setId';
export const INDEX_HISTORY_BY_SET_COMPLETED = 'by_setId_completedAt';
export const INDEX_HISTORY_BY_SESSION_ID = 'by_sessionId';
export const INDEX_HISTORY_BY_ROOT_SESSION = 'by_rootSessionId';

export type StorageErrorCode =
  | 'QUOTA_EXCEEDED'
  | 'DB_ACCESS_FAILED'
  | 'TX_FAILED'
  | 'CONFLICT'
  | 'UNSUPPORTED'
  | 'MIGRATION_FAILED';

export class StorageError extends Error {
  readonly code: StorageErrorCode;
  readonly causeError?: unknown;

  constructor(code: StorageErrorCode, message: string, causeError?: unknown) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
    this.causeError = causeError;
  }
}

export class ConflictError extends StorageError {
  readonly expectedRevision: number;
  readonly actualRevision: number;
  readonly scope: 'active_session' | 'question_set';

  constructor(
    message: string,
    params: {
      expectedRevision: number;
      actualRevision: number;
      scope: 'active_session' | 'question_set';
    }
  ) {
    super('CONFLICT', message);
    this.name = 'ConflictError';
    this.expectedRevision = params.expectedRevision;
    this.actualRevision = params.actualRevision;
    this.scope = params.scope;
  }
}

export function classifyDomError(error: unknown, fallbackMessage: string): StorageError {
  if (error instanceof StorageError) {
    return error;
  }
  const errObj = error as { name?: string; message?: string } | null;
  const name = errObj?.name ?? '';
  const msg = errObj?.message ?? '';

  if (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    msg.toLowerCase().includes('quota')
  ) {
    return new StorageError(
      'QUOTA_EXCEEDED',
      '保存容量が不足しているため保存できませんでした。不要な問題集や履歴を削除して空き容量を確保してください。',
      error
    );
  }

  if (
    name === 'SecurityError' ||
    name === 'InvalidStateError' ||
    name === 'UnknownError'
  ) {
    return new StorageError(
      'DB_ACCESS_FAILED',
      'ブラウザのデータ保存領域（IndexedDB）にアクセスできませんでした。プライベートブラウズ設定等を確認してください。',
      error
    );
  }

  return new StorageError('TX_FAILED', fallbackMessage, error);
}

export function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(classifyDomError(request.error, 'データの読み書きに失敗しました。'));
  });
}

export function waitForTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let customRejection: StorageError | null = null;
    const origAbort = tx.onabort;

    tx.oncomplete = () => resolve();
    tx.onerror = () => {
      if (customRejection) {
        reject(customRejection);
        return;
      }
      reject(
        classifyDomError(
          tx.error,
          'データの保存処理を完了できませんでした。変更は取り消されました。'
        )
      );
    };
    tx.onabort = (ev) => {
      if (typeof origAbort === 'function') {
        origAbort.call(tx, ev);
      }
      if (customRejection) {
        reject(customRejection);
        return;
      }
      reject(
        classifyDomError(
          tx.error,
          'データの保存処理が中断されました。変更は取り消されました。'
        )
      );
    };

    // Allow caller to attach a specific typed error (e.g. ConflictError) before calling abort()
    (tx as IDBTransaction & { __setAbortError?: (e: StorageError) => void }).__setAbortError =
      (e: StorageError) => {
        customRejection = e;
      };
  });
}

export function abortTransactionWithError(tx: IDBTransaction, error: StorageError): void {
  const holder = tx as IDBTransaction & { __setAbortError?: (e: StorageError) => void };
  holder.__setAbortError?.(error);
  try {
    tx.abort();
  } catch {
    // Transaction might already be aborted/inactive
  }
}

export function openDatabase(
  dbName: string = DEFAULT_DB_NAME,
  indexedDbImpl?: IDBFactory
): Promise<IDBDatabase> {
  const factory =
    indexedDbImpl ?? (typeof indexedDB !== 'undefined' ? indexedDB : undefined);

  if (!factory) {
    return Promise.reject(
      new StorageError(
        'UNSUPPORTED',
        'このブラウザはIndexedDBに対応していないため、データを保存できません。'
      )
    );
  }

  return new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(dbName, DB_VERSION);
    } catch (err) {
      reject(classifyDomError(err, 'データベースを開けませんでした。'));
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_QUESTION_SETS)) {
        const setStore = db.createObjectStore(STORE_QUESTION_SETS, { keyPath: 'id' });
        setStore.createIndex(INDEX_SETS_BY_IMPORTED_AT, 'importedAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_ACTIVE_SESSION)) {
        db.createObjectStore(STORE_ACTIVE_SESSION, { keyPath: 'key' });
      }

      if (!db.objectStoreNames.contains(STORE_HISTORY)) {
        const historyStore = db.createObjectStore(STORE_HISTORY, { keyPath: 'id' });
        historyStore.createIndex(INDEX_HISTORY_BY_SET_ID, 'setId', { unique: false });
        historyStore.createIndex(
          INDEX_HISTORY_BY_SET_COMPLETED,
          ['setId', 'completedAt'],
          { unique: false }
        );
        historyStore.createIndex(INDEX_HISTORY_BY_SESSION_ID, 'sessionId', {
          unique: true,
        });
        historyStore.createIndex(INDEX_HISTORY_BY_ROOT_SESSION, 'rootSessionId', {
          unique: false,
        });
      }

      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };

    request.onblocked = () => {
      reject(
        new StorageError(
          'DB_ACCESS_FAILED',
          '他のタブで古いバージョンのアプリが開かれています。他のタブを閉じてから再読み込みしてください。'
        )
      );
    };

    request.onerror = () => {
      reject(classifyDomError(request.error, 'データベースを開けませんでした。'));
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        // Close cleanly so newer SW / tab versions never get blocked or corrupt data
        db.close();
      };
      resolve(db);
    };
  });
}

export const SYNC_CHANNEL_NAME = 'nasumon_generic_db_sync';

export function createSyncChannel(
  onMessage?: (msg: SyncMessage) => void
): {
  notify: (msg: Omit<SyncMessage, 'timestamp'>) => void;
  close: () => void;
} {
  if (typeof BroadcastChannel === 'undefined') {
    return {
      notify: () => {},
      close: () => {},
    };
  }

  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
    if (onMessage) {
      channel.onmessage = (event: MessageEvent<SyncMessage>) => {
        if (event.data && typeof event.data === 'object' && 'type' in event.data) {
          onMessage(event.data);
        }
      };
    }
  } catch {
    channel = null;
  }

  return {
    notify: (msg) => {
      try {
        channel?.postMessage({ ...msg, timestamp: Date.now() });
      } catch {
        // Ignore BroadcastChannel failures
      }
    },
    close: () => {
      try {
        channel?.close();
      } catch {
        // Ignore close failures
      }
    },
  };
}
