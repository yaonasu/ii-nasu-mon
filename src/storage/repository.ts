import { generateId, LEGACY_STORAGE_KEY } from '../domain/questionSet';
import type {
  ActiveSessionRecord,
  QuestionSet,
  QuestionSetMeta,
  QuizQuestion,
  StudyHistory,
  StudyHistoryItem,
  StudyOutcome,
  StudyType,
} from '../domain/types';
import {
  abortTransactionWithError,
  classifyDomError,
  ConflictError,
  DEFAULT_DB_NAME,
  INDEX_HISTORY_BY_SESSION_ID,
  INDEX_HISTORY_BY_SET_ID,
  openDatabase,
  requestToPromise,
  STORE_ACTIVE_SESSION,
  STORE_HISTORY,
  STORE_META,
  STORE_QUESTION_SETS,
  StorageError,
  waitForTransaction,
} from './database';

const META_MIGRATION_KEY = 'legacy_migration_v1';
const META_SESSION_GUARD_KEY = 'active_session_guard';

interface LegacyMigrationMeta {
  key: typeof META_MIGRATION_KEY;
  completedAt: string;
  migratedCount: number;
}

interface SessionGuardMeta {
  key: typeof META_SESSION_GUARD_KEY;
  lastRevision: number;
}

export interface MigrationResult {
  migratedCount: number;
  alreadyMigrated: boolean;
}

export interface ActiveSessionSnapshot {
  session: ActiveSessionRecord | null;
  guardRevision: number;
}

export interface CompleteSessionInput {
  setId: string;
  sessionId: string;
  rootSessionId: string;
  sourceSessionId: string | null;
  studyType: StudyType;
  outcome?: StudyOutcome;
  totalCount?: number;
  startedAt: string;
  completedAt?: string;
  items: StudyHistoryItem[];
  expectedRevision: number;
}

export interface CompleteSessionResult {
  status: 'completed' | 'already_completed';
  history: StudyHistory;
  guardRevision: number;
}

export type FinalizeLeftoverResult =
  | { status: 'none'; guardRevision: number }
  | { status: 'cleared_empty'; guardRevision: number }
  | { status: 'already_completed'; history: StudyHistory; guardRevision: number }
  | { status: 'finalized_interrupted'; history: StudyHistory; guardRevision: number };

function normalizeHistoryRecord(raw: StudyHistory): StudyHistory {
  const answeredCount =
    typeof raw.answeredCount === 'number' && Number.isFinite(raw.answeredCount)
      ? raw.answeredCount
      : raw.items.length;
  const totalCount =
    typeof raw.totalCount === 'number' && Number.isFinite(raw.totalCount)
      ? Math.max(raw.totalCount, answeredCount)
      : answeredCount;
  const outcome: StudyOutcome =
    raw.outcome === 'interrupted' ? 'interrupted' : 'completed';

  return {
    ...raw,
    outcome,
    totalCount,
    answeredCount,
  };
}

export interface StorageAdapterOptions {
  dbName?: string;
  indexedDb?: IDBFactory;
  localStorage?: Pick<Storage, 'getItem' | 'removeItem'> | null;
}

function validateLegacyQuestionSet(
  raw: unknown,
  index: number
): { ok: true; set: QuestionSet } | { ok: false; error: string } {
  const label = `旧データ${index + 1}件目`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: `${label}の形式が不正です。` };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || obj.id.trim().length === 0) {
    return { ok: false, error: `${label}のIDが不正です。` };
  }
  if (typeof obj.name !== 'string' || obj.name.trim().length === 0) {
    return { ok: false, error: `${label}の問題集名称が空または不正です。` };
  }
  if (!Array.isArray(obj.questions) || obj.questions.length === 0) {
    return { ok: false, error: `${label}（「${obj.name.trim()}」）の問題が空または不正です。` };
  }

  const questions: QuizQuestion[] = [];
  for (let i = 0; i < obj.questions.length; i++) {
    const q = obj.questions[i];
    if (!q || typeof q !== 'object' || Array.isArray(q)) {
      return { ok: false, error: `${label}の${i + 1}問目の形式が不正です。` };
    }
    const qo = q as Record<string, unknown>;
    if (typeof qo.questionText !== 'string' || qo.questionText.trim().length === 0) {
      return { ok: false, error: `${label}の${i + 1}問目の問題文が空または不正です。` };
    }
    if (typeof qo.answerText !== 'string' || qo.answerText.trim().length === 0) {
      return { ok: false, error: `${label}の${i + 1}問目の回答が空または不正です。` };
    }
    questions.push({
      id:
        typeof qo.id === 'string' && qo.id.trim().length > 0
          ? qo.id.trim()
          : generateId(`q-${i + 1}`),
      questionText: qo.questionText.trim(),
      answerText: qo.answerText.trim(),
    });
  }

  return {
    ok: true,
    set: {
      id: obj.id.trim(),
      name: obj.name.trim(),
      questions,
      importedAt:
        typeof obj.importedAt === 'string' && obj.importedAt.length > 0
          ? obj.importedAt
          : new Date().toISOString(),
      revision: 1,
      // Deliberately strip legacy lastResult per specification
    },
  };
}

export function createStudyRepository(options: StorageAdapterOptions = {}) {
  const dbName = options.dbName ?? DEFAULT_DB_NAME;
  const getLocalStorage = (): Pick<Storage, 'getItem' | 'removeItem'> | null => {
    if (options.localStorage !== undefined) return options.localStorage;
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    return null;
  };

  let dbPromise: Promise<IDBDatabase> | null = null;

  async function getDb(): Promise<IDBDatabase> {
    if (dbPromise) {
      const existing = await dbPromise.catch(() => null);
      if (existing) {
        try {
          // Probe if connection is still open (may close on versionchange)
          const tx = existing.transaction(STORE_META, 'readonly');
          tx.abort();
          return existing;
        } catch {
          dbPromise = null;
        }
      } else {
        dbPromise = null;
      }
    }

    dbPromise = openDatabase(dbName, options.indexedDb);
    try {
      return await dbPromise;
    } catch (err) {
      dbPromise = null;
      throw err;
    }
  }

  async function migrateLegacyQuestionSets(): Promise<MigrationResult> {
    const storage = getLocalStorage();
    let rawLegacy: string | null = null;
    try {
      rawLegacy = storage?.getItem(LEGACY_STORAGE_KEY) ?? null;
    } catch {
      return { migratedCount: 0, alreadyMigrated: false };
    }

    const db = await getDb();

    // Fast path if no legacy data remains
    if (!rawLegacy) {
      return { migratedCount: 0, alreadyMigrated: true };
    }

    // Check prior completion before validating stale leftover localStorage data
    const checkTx = db.transaction(STORE_META, 'readonly');
    const checkTxDone = waitForTransaction(checkTx);
    const priorMeta = (await requestToPromise(
      checkTx.objectStore(STORE_META).get(META_MIGRATION_KEY)
    )) as LegacyMigrationMeta | undefined;
    await checkTxDone;

    if (priorMeta) {
      try {
        storage?.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        // Ignore remove failures
      }
      return { migratedCount: 0, alreadyMigrated: true };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawLegacy);
    } catch (err) {
      throw new StorageError(
        'MIGRATION_FAILED',
        '旧データ（localStorage）の読み取りに失敗しました。元データは削除せず保持しています。',
        err
      );
    }

    if (!Array.isArray(parsed)) {
      throw new StorageError(
        'MIGRATION_FAILED',
        '旧データ（localStorage）の形式が配列ではないため移行を中止しました。元データは削除せず保持しています。'
      );
    }

    const legacyList: QuestionSet[] = [];
    const seenIds = new Set<string>();
    for (let i = 0; i < parsed.length; i++) {
      const result = validateLegacyQuestionSet(parsed[i], i);
      if (!result.ok) {
        throw new StorageError(
          'MIGRATION_FAILED',
          `旧データの検証に失敗したため移行を中止しました（${result.error}）。元データは削除せず保持しています。`
        );
      }
      if (seenIds.has(result.set.id)) {
        throw new StorageError(
          'MIGRATION_FAILED',
          `旧データ内に重複したID（${result.set.id}）が見つかったため移行を中止しました。元データは削除せず保持しています。`
        );
      }
      seenIds.add(result.set.id);
      legacyList.push(result.set);
    }

    const tx = db.transaction([STORE_QUESTION_SETS, STORE_META], 'readwrite');
    const txDone = waitForTransaction(tx);

    try {
      const metaStore = tx.objectStore(STORE_META);
      const setStore = tx.objectStore(STORE_QUESTION_SETS);

      const existingMeta = (await requestToPromise(
        metaStore.get(META_MIGRATION_KEY)
      )) as LegacyMigrationMeta | undefined;

      if (existingMeta) {
        await txDone;
        // Safe cleanup of stale localStorage key after verified prior completion
        try {
          storage?.removeItem(LEGACY_STORAGE_KEY);
        } catch {
          // Ignore remove failures
        }
        return { migratedCount: 0, alreadyMigrated: true };
      }

      let migratedCount = 0;
      for (const legacySet of legacyList) {
        const alreadyStored = await requestToPromise(setStore.get(legacySet.id));
        if (!alreadyStored) {
          await requestToPromise(setStore.put(legacySet));
          migratedCount += 1;
        }
      }

      const metaRecord: LegacyMigrationMeta = {
        key: META_MIGRATION_KEY,
        completedAt: new Date().toISOString(),
        migratedCount,
      };
      await requestToPromise(metaStore.put(metaRecord));

      await txDone;

      // Remove legacy localStorage data ONLY after transaction commit succeeded
      try {
        storage?.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        // Ignore remove errors; idempotency marker prevents re-importing duplicates
      }

      return { migratedCount, alreadyMigrated: false };
    } catch (err) {
      abortTransactionWithError(
        tx,
        classifyDomError(
          err,
          '旧問題集データの移行に失敗しました。元データは削除せず保持しています。'
        )
      );
      await txDone.catch(() => {});
      throw classifyDomError(
        err,
        '旧問題集データの移行に失敗しました。元データは削除せず保持しています。'
      );
    }
  }

  async function getQuestionSets(): Promise<QuestionSet[]> {
    const db = await getDb();
    const tx = db.transaction(STORE_QUESTION_SETS, 'readonly');
    const txDone = waitForTransaction(tx);
    const sets = (await requestToPromise(
      tx.objectStore(STORE_QUESTION_SETS).getAll()
    )) as QuestionSet[];
    await txDone;
    return sets.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  }

  async function getQuestionSetById(setId: string): Promise<QuestionSet | null> {
    const db = await getDb();
    const tx = db.transaction(STORE_QUESTION_SETS, 'readonly');
    const txDone = waitForTransaction(tx);
    const result = (await requestToPromise(
      tx.objectStore(STORE_QUESTION_SETS).get(setId)
    )) as QuestionSet | undefined;
    await txDone;
    return result ?? null;
  }

  async function importQuestionSets(newSets: QuestionSet[]): Promise<QuestionSet[]> {
    if (newSets.length === 0) return [];
    const db = await getDb();
    const tx = db.transaction(STORE_QUESTION_SETS, 'readwrite');
    const txDone = waitForTransaction(tx);

    try {
      const store = tx.objectStore(STORE_QUESTION_SETS);
      const saved: QuestionSet[] = [];
      for (const item of newSets) {
        const record: QuestionSet = {
          id: item.id,
          name: item.name,
          questions: item.questions.map((q) => ({
            id: q.id,
            questionText: q.questionText,
            answerText: q.answerText,
          })),
          importedAt: item.importedAt,
          revision: 1,
        };
        await requestToPromise(store.add(record));
        saved.push(record);
      }
      await txDone;
      return saved;
    } catch (err) {
      const typed = classifyDomError(
        err,
        '問題集の保存に失敗しました。容量不足やアクセス権限を確認してください。'
      );
      abortTransactionWithError(tx, typed);
      await txDone.catch(() => {});
      throw typed;
    }
  }

  async function deleteQuestionSet(setId: string): Promise<{
    deletedActiveSession: boolean;
    guardRevision: number;
  }> {
    const db = await getDb();
    const tx = db.transaction(
      [STORE_QUESTION_SETS, STORE_HISTORY, STORE_ACTIVE_SESSION, STORE_META],
      'readwrite'
    );
    const txDone = waitForTransaction(tx);

    try {
      const setStore = tx.objectStore(STORE_QUESTION_SETS);
      const historyStore = tx.objectStore(STORE_HISTORY);
      const sessionStore = tx.objectStore(STORE_ACTIVE_SESSION);
      const metaStore = tx.objectStore(STORE_META);

      await requestToPromise(setStore.delete(setId));

      // Delete all history records belonging to this question set
      const historyIndex = historyStore.index(INDEX_HISTORY_BY_SET_ID);
      const historyKeys = (await requestToPromise(
        historyIndex.getAllKeys(setId)
      )) as IDBValidKey[];
      for (const key of historyKeys) {
        await requestToPromise(historyStore.delete(key));
      }

      // Delete active session if it belongs to this question set
      const active = (await requestToPromise(
        sessionStore.get('current')
      )) as ActiveSessionRecord | undefined;
      const guard = (await requestToPromise(
        metaStore.get(META_SESSION_GUARD_KEY)
      )) as SessionGuardMeta | undefined;
      let guardRevision = guard?.lastRevision ?? 0;
      let deletedActiveSession = false;

      if (active && active.setId === setId) {
        await requestToPromise(sessionStore.delete('current'));
        guardRevision += 1;
        await requestToPromise(
          metaStore.put({
            key: META_SESSION_GUARD_KEY,
            lastRevision: guardRevision,
          } satisfies SessionGuardMeta)
        );
        deletedActiveSession = true;
      }

      await txDone;
      return { deletedActiveSession, guardRevision };
    } catch (err) {
      const typed = classifyDomError(
        err,
        '問題集および関連データの削除に失敗しました。変更は取り消されました。'
      );
      abortTransactionWithError(tx, typed);
      await txDone.catch(() => {});
      throw typed;
    }
  }

  async function getActiveSessionSnapshot(): Promise<ActiveSessionSnapshot> {
    const db = await getDb();
    const tx = db.transaction([STORE_ACTIVE_SESSION, STORE_META], 'readonly');
    const txDone = waitForTransaction(tx);
    const session = (await requestToPromise(
      tx.objectStore(STORE_ACTIVE_SESSION).get('current')
    )) as ActiveSessionRecord | undefined;
    const guard = (await requestToPromise(
      tx.objectStore(STORE_META).get(META_SESSION_GUARD_KEY)
    )) as SessionGuardMeta | undefined;
    await txDone;
    return {
      session: session ?? null,
      guardRevision: guard?.lastRevision ?? 0,
    };
  }

  async function saveActiveSession(
    sessionData: Omit<ActiveSessionRecord, 'key' | 'revision' | 'updatedAt'>,
    expectedRevision: number
  ): Promise<ActiveSessionRecord> {
    const db = await getDb();
    const tx = db.transaction(
      [STORE_ACTIVE_SESSION, STORE_META, STORE_QUESTION_SETS],
      'readwrite'
    );
    const txDone = waitForTransaction(tx);

    try {
      const setStore = tx.objectStore(STORE_QUESTION_SETS);
      const sessionStore = tx.objectStore(STORE_ACTIVE_SESSION);
      const metaStore = tx.objectStore(STORE_META);

      const parentSet = await requestToPromise(setStore.get(sessionData.setId));
      if (!parentSet) {
        const conflict = new ConflictError(
          'この問題集は別のタブで削除されました。最新状態を読み込んでください。',
          {
            expectedRevision,
            actualRevision: expectedRevision,
            scope: 'question_set',
          }
        );
        abortTransactionWithError(tx, conflict);
        await txDone.catch(() => {});
        throw conflict;
      }

      const guard = (await requestToPromise(
        metaStore.get(META_SESSION_GUARD_KEY)
      )) as SessionGuardMeta | undefined;
      const currentGuardRev = guard?.lastRevision ?? 0;

      if (currentGuardRev !== expectedRevision) {
        const conflict = new ConflictError(
          '別のタブで学習状態が更新されました。最新状態を読み込むまで保存を一時停止しています。',
          {
            expectedRevision,
            actualRevision: currentGuardRev,
            scope: 'active_session',
          }
        );
        abortTransactionWithError(tx, conflict);
        await txDone.catch(() => {});
        throw conflict;
      }

      const nextRevision = currentGuardRev + 1;
      const record: ActiveSessionRecord = {
        ...sessionData,
        key: 'current',
        updatedAt: new Date().toISOString(),
        revision: nextRevision,
      };

      await requestToPromise(sessionStore.put(record));
      await requestToPromise(
        metaStore.put({
          key: META_SESSION_GUARD_KEY,
          lastRevision: nextRevision,
        } satisfies SessionGuardMeta)
      );

      await txDone;
      return record;
    } catch (err) {
      if (err instanceof StorageError) {
        throw err;
      }
      const typed = classifyDomError(
        err,
        '学習途中の状態を保存できませんでした。このまま学習は続けられます。'
      );
      abortTransactionWithError(tx, typed);
      await txDone.catch(() => {});
      throw typed;
    }
  }

  async function clearActiveSession(expectedRevision: number): Promise<number> {
    const db = await getDb();
    const tx = db.transaction([STORE_ACTIVE_SESSION, STORE_META], 'readwrite');
    const txDone = waitForTransaction(tx);

    try {
      const sessionStore = tx.objectStore(STORE_ACTIVE_SESSION);
      const metaStore = tx.objectStore(STORE_META);

      const guard = (await requestToPromise(
        metaStore.get(META_SESSION_GUARD_KEY)
      )) as SessionGuardMeta | undefined;
      const currentGuardRev = guard?.lastRevision ?? 0;

      if (currentGuardRev !== expectedRevision) {
        const conflict = new ConflictError(
          '別のタブで学習状態が更新されました。最新状態を読み込んでください。',
          {
            expectedRevision,
            actualRevision: currentGuardRev,
            scope: 'active_session',
          }
        );
        abortTransactionWithError(tx, conflict);
        await txDone.catch(() => {});
        throw conflict;
      }

      const nextRevision = currentGuardRev + 1;
      await requestToPromise(sessionStore.delete('current'));
      await requestToPromise(
        metaStore.put({
          key: META_SESSION_GUARD_KEY,
          lastRevision: nextRevision,
        } satisfies SessionGuardMeta)
      );

      await txDone;
      return nextRevision;
    } catch (err) {
      if (err instanceof StorageError) {
        throw err;
      }
      const typed = classifyDomError(err, '途中状態の削除に失敗しました。');
      abortTransactionWithError(tx, typed);
      await txDone.catch(() => {});
      throw typed;
    }
  }

  async function completeStudySession(
    input: CompleteSessionInput
  ): Promise<CompleteSessionResult> {
    const db = await getDb();
    const tx = db.transaction(
      [STORE_HISTORY, STORE_ACTIVE_SESSION, STORE_META, STORE_QUESTION_SETS],
      'readwrite'
    );
    const txDone = waitForTransaction(tx);

    try {
      const historyStore = tx.objectStore(STORE_HISTORY);
      const sessionStore = tx.objectStore(STORE_ACTIVE_SESSION);
      const metaStore = tx.objectStore(STORE_META);
      const setStore = tx.objectStore(STORE_QUESTION_SETS);

      // Double-completion prevention via unique sessionId index
      const existingHistory = (await requestToPromise(
        historyStore.index(INDEX_HISTORY_BY_SESSION_ID).get(input.sessionId)
      )) as StudyHistory | undefined;

      const guard = (await requestToPromise(
        metaStore.get(META_SESSION_GUARD_KEY)
      )) as SessionGuardMeta | undefined;
      const currentGuardRev = guard?.lastRevision ?? 0;

      if (existingHistory) {
        await txDone;
        return {
          status: 'already_completed',
          history: normalizeHistoryRecord(existingHistory),
          guardRevision: currentGuardRev,
        };
      }

      const parentSet = await requestToPromise(setStore.get(input.setId));
      if (!parentSet) {
        const conflict = new ConflictError(
          'この問題集は別のタブで削除されたため、履歴を保存できませんでした。',
          {
            expectedRevision: input.expectedRevision,
            actualRevision: currentGuardRev,
            scope: 'question_set',
          }
        );
        abortTransactionWithError(tx, conflict);
        await txDone.catch(() => {});
        throw conflict;
      }

      if (currentGuardRev !== input.expectedRevision) {
        const conflict = new ConflictError(
          '別のタブで学習状態が更新されました。最新状態を確認してからやり直してください。',
          {
            expectedRevision: input.expectedRevision,
            actualRevision: currentGuardRev,
            scope: 'active_session',
          }
        );
        abortTransactionWithError(tx, conflict);
        await txDone.catch(() => {});
        throw conflict;
      }

      const correctCount = input.items.filter((i) => i.result === 'correct').length;
      const incorrectCount = input.items.filter((i) => i.result === 'incorrect').length;
      const skippedCount = input.items.filter((i) => i.result === 'skipped').length;
      const answeredCount = input.items.length;
      const totalCount =
        typeof input.totalCount === 'number' && Number.isFinite(input.totalCount)
          ? Math.max(input.totalCount, answeredCount)
          : answeredCount;
      const outcome: StudyOutcome =
        input.outcome === 'interrupted' ? 'interrupted' : 'completed';

      const historyRecord: StudyHistory = {
        id: generateId('hist'),
        setId: input.setId,
        sessionId: input.sessionId,
        rootSessionId: input.rootSessionId,
        sourceSessionId: input.sourceSessionId,
        studyType: input.studyType,
        outcome,
        startedAt: input.startedAt,
        completedAt: input.completedAt ?? new Date().toISOString(),
        totalCount,
        answeredCount,
        correctCount,
        incorrectCount,
        skippedCount,
        items: input.items.map((i) => ({
          questionId: i.questionId,
          result: i.result,
        })),
      };

      const nextRevision = currentGuardRev + 1;
      await requestToPromise(historyStore.add(historyRecord));
      await requestToPromise(sessionStore.delete('current'));
      await requestToPromise(
        metaStore.put({
          key: META_SESSION_GUARD_KEY,
          lastRevision: nextRevision,
        } satisfies SessionGuardMeta)
      );

      await txDone;
      return {
        status: 'completed',
        history: historyRecord,
        guardRevision: nextRevision,
      };
    } catch (err) {
      if (err instanceof StorageError) {
        throw err;
      }
      const typed = classifyDomError(
        err,
        '学習履歴の保存に失敗しました。画面は維持されています。'
      );
      abortTransactionWithError(tx, typed);
      await txDone.catch(() => {});
      throw typed;
    }
  }

  async function finalizeLeftoverActiveSession(): Promise<FinalizeLeftoverResult> {
    const db = await getDb();
    const tx = db.transaction(
      [STORE_HISTORY, STORE_ACTIVE_SESSION, STORE_META, STORE_QUESTION_SETS],
      'readwrite'
    );
    const txDone = waitForTransaction(tx);

    try {
      const historyStore = tx.objectStore(STORE_HISTORY);
      const sessionStore = tx.objectStore(STORE_ACTIVE_SESSION);
      const metaStore = tx.objectStore(STORE_META);
      const setStore = tx.objectStore(STORE_QUESTION_SETS);

      const active = (await requestToPromise(
        sessionStore.get('current')
      )) as ActiveSessionRecord | undefined;
      const guard = (await requestToPromise(
        metaStore.get(META_SESSION_GUARD_KEY)
      )) as SessionGuardMeta | undefined;
      const currentGuardRev = guard?.lastRevision ?? 0;

      if (!active) {
        await txDone;
        return { status: 'none', guardRevision: currentGuardRev };
      }

      const existingHistory = (await requestToPromise(
        historyStore.index(INDEX_HISTORY_BY_SESSION_ID).get(active.sessionId)
      )) as StudyHistory | undefined;

      const nextRevision = currentGuardRev + 1;

      if (existingHistory) {
        await requestToPromise(sessionStore.delete('current'));
        await requestToPromise(
          metaStore.put({
            key: META_SESSION_GUARD_KEY,
            lastRevision: nextRevision,
          } satisfies SessionGuardMeta)
        );
        await txDone;
        return {
          status: 'already_completed',
          history: normalizeHistoryRecord(existingHistory),
          guardRevision: nextRevision,
        };
      }

      const parentSet = await requestToPromise(setStore.get(active.setId));
      if (!parentSet || active.records.length === 0) {
        await requestToPromise(sessionStore.delete('current'));
        await requestToPromise(
          metaStore.put({
            key: META_SESSION_GUARD_KEY,
            lastRevision: nextRevision,
          } satisfies SessionGuardMeta)
        );
        await txDone;
        return { status: 'cleared_empty', guardRevision: nextRevision };
      }

      const correctCount = active.records.filter((i) => i.result === 'correct').length;
      const incorrectCount = active.records.filter((i) => i.result === 'incorrect').length;
      const skippedCount = active.records.filter((i) => i.result === 'skipped').length;
      const answeredCount = active.records.length;
      const totalCount = Math.max(active.questionIds.length, answeredCount);

      const historyRecord: StudyHistory = {
        id: generateId('hist'),
        setId: active.setId,
        sessionId: active.sessionId,
        rootSessionId: active.rootSessionId,
        sourceSessionId: active.sourceSessionId,
        studyType: active.studyType,
        outcome: 'interrupted',
        startedAt: active.startedAt,
        completedAt: active.updatedAt || new Date().toISOString(),
        totalCount,
        answeredCount,
        correctCount,
        incorrectCount,
        skippedCount,
        items: active.records.map((i) => ({
          questionId: i.questionId,
          result: i.result,
        })),
      };

      await requestToPromise(historyStore.add(historyRecord));
      await requestToPromise(sessionStore.delete('current'));
      await requestToPromise(
        metaStore.put({
          key: META_SESSION_GUARD_KEY,
          lastRevision: nextRevision,
        } satisfies SessionGuardMeta)
      );

      await txDone;
      return {
        status: 'finalized_interrupted',
        history: historyRecord,
        guardRevision: nextRevision,
      };
    } catch (err) {
      if (err instanceof StorageError) {
        abortTransactionWithError(tx, err);
        await txDone.catch(() => {});
        throw err;
      }
      const typed = classifyDomError(
        err,
        '前回の途中状態の履歴変換に失敗しました。元データは削除せず保持しています。'
      );
      abortTransactionWithError(tx, typed);
      await txDone.catch(() => {});
      throw typed;
    }
  }

  async function getHistoryForSet(setId: string): Promise<StudyHistory[]> {
    const db = await getDb();
    const tx = db.transaction(STORE_HISTORY, 'readonly');
    const txDone = waitForTransaction(tx);
    const list = (await requestToPromise(
      tx
        .objectStore(STORE_HISTORY)
        .index(INDEX_HISTORY_BY_SET_ID)
        .getAll(setId)
    )) as StudyHistory[];
    await txDone;
    return list
      .map(normalizeHistoryRecord)
      .sort((a, b) => b.completedAt.localeCompare(a.completedAt));
  }

  async function getAllHistoryMeta(): Promise<Record<string, QuestionSetMeta>> {
    const db = await getDb();
    const tx = db.transaction(STORE_HISTORY, 'readonly');
    const txDone = waitForTransaction(tx);
    const all = (await requestToPromise(
      tx.objectStore(STORE_HISTORY).getAll()
    )) as StudyHistory[];
    await txDone;

    const metaMap: Record<string, QuestionSetMeta> = {};
    for (const rawItem of all) {
      const item = normalizeHistoryRecord(rawItem);
      const prev = metaMap[item.setId];
      if (!prev) {
        metaMap[item.setId] = {
          historyCount: 1,
          latestHistory: item,
        };
      } else {
        prev.historyCount += 1;
        if (
          !prev.latestHistory ||
          item.completedAt.localeCompare(prev.latestHistory.completedAt) > 0
        ) {
          prev.latestHistory = item;
        }
      }
    }
    return metaMap;
  }

  async function deleteHistoryEntry(historyId: string): Promise<void> {
    const db = await getDb();
    const tx = db.transaction(STORE_HISTORY, 'readwrite');
    const txDone = waitForTransaction(tx);
    try {
      await requestToPromise(tx.objectStore(STORE_HISTORY).delete(historyId));
      await txDone;
    } catch (err) {
      const typed = classifyDomError(err, '学習履歴の削除に失敗しました。');
      abortTransactionWithError(tx, typed);
      await txDone.catch(() => {});
      throw typed;
    }
  }

  async function deleteAllHistoryForSet(setId: string): Promise<void> {
    const db = await getDb();
    const tx = db.transaction(STORE_HISTORY, 'readwrite');
    const txDone = waitForTransaction(tx);
    try {
      const store = tx.objectStore(STORE_HISTORY);
      const keys = (await requestToPromise(
        store.index(INDEX_HISTORY_BY_SET_ID).getAllKeys(setId)
      )) as IDBValidKey[];
      for (const key of keys) {
        await requestToPromise(store.delete(key));
      }
      await txDone;
    } catch (err) {
      const typed = classifyDomError(err, '学習履歴の一括削除に失敗しました。');
      abortTransactionWithError(tx, typed);
      await txDone.catch(() => {});
      throw typed;
    }
  }

  async function close(): Promise<void> {
    if (!dbPromise) return;
    const db = await dbPromise.catch(() => null);
    dbPromise = null;
    db?.close();
  }

  return {
    getDb,
    close,
    migrateLegacyQuestionSets,
    getQuestionSets,
    getQuestionSetById,
    importQuestionSets,
    deleteQuestionSet,
    getActiveSessionSnapshot,
    saveActiveSession,
    clearActiveSession,
    completeStudySession,
    finalizeLeftoverActiveSession,
    getHistoryForSet,
    getAllHistoryMeta,
    deleteHistoryEntry,
    deleteAllHistoryForSet,
  };
}

export const studyRepository = createStudyRepository();
