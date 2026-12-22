import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { LEGACY_STORAGE_KEY, parseQuestionSetJson } from '../domain/questionSet';
import type { StudySession } from '../domain/types';
import {
  STORE_META,
  StorageError,
  requestToPromise,
  waitForTransaction,
} from '../storage/database';
import { createStudyRepository } from '../storage/repository';
import {
  createSessionCoordinator,
  type SessionRepositoryPort,
} from '../storage/sessionCoordinator';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

function makeParsedSet(name: string, pairs: Array<[string, string]>) {
  const res = parseQuestionSetJson(
    JSON.stringify({
      問題集名称: name,
      問題集: pairs.map(([q, a]) => ({ 問題文: q, 回答: a })),
    })
  );
  if (!res.ok) throw new Error(res.error);
  return res.questionSet;
}

function makeSession(
  set: ReturnType<typeof makeParsedSet>,
  sessionId: string,
  overrides: Partial<StudySession> = {}
): StudySession {
  const now = '2026-12-21T10:00:00.000Z';
  return {
    setId: set.id,
    setName: set.name,
    sessionId,
    rootSessionId: sessionId,
    sourceSessionId: null,
    studyType: 'normal',
    queue: set.questions,
    currentIndex: 0,
    records: [],
    startedAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('STEP 2-A Data Integrity Tests (R01 / R02 / R03)', () => {
  let idb: IDBFactory;
  let dbName: string;

  beforeEach(() => {
    idb = new IDBFactory();
    dbName = `integrity_db_${Math.random().toString(36).slice(2, 10)}`;
  });

  // =========================================================================
  // R01: 学習セッション切替時の保存失敗対策
  // =========================================================================
  describe('R01: session switch save failure handling', () => {
    it('keeps old DB session intact and marks new session unsaved when switch save fails, then persists latest on retry', async () => {
      const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
      const setA = makeParsedSet('問題集A', [
        ['A1', 'AnsA1'],
        ['A2', 'AnsA2'],
      ]);
      const setB = makeParsedSet('問題集B', [
        ['B1', 'AnsB1'],
        ['B2', 'AnsB2'],
      ]);
      await repo.importQuestionSets([setA, setB]);

      let failNextSave = false;
      const wrappedRepo: SessionRepositoryPort = {
        getActiveSessionSnapshot: () => repo.getActiveSessionSnapshot(),
        saveActiveSession: (data, expectedRev) => {
          if (failNextSave) {
            return Promise.reject(
              new StorageError('QUOTA_EXCEEDED', '容量不足のため保存できませんでした。')
            );
          }
          return repo.saveActiveSession(data, expectedRev);
        },
        clearActiveSession: (rev) => repo.clearActiveSession(rev),
        completeStudySession: (input) => repo.completeStudySession(input),
      };

      const coordinator = createSessionCoordinator(wrappedRepo);
      await coordinator.hydrateFromDb();

      // Persist old session S1 (setA, answered 1st question)
      const oldSession = makeSession(setA, 'sess-old', {
        currentIndex: 1,
        records: [{ question: setA.questions[0], result: 'correct' }],
      });
      await coordinator.startSession(oldSession);
      expect(coordinator.getState().activeDbSession?.sessionId).toBe('sess-old');
      expect(coordinator.getState().hasUnsavedNewSession).toBe(false);

      // Fail saving new session S2 (setB)
      failNextSave = true;
      const newSession = makeSession(setB, 'sess-new');
      await coordinator.startSession(newSession);

      // In-memory state clearly separates unsaved S2 from DB S1
      const failedState = coordinator.getState();
      expect(failedState.hasUnsavedNewSession).toBe(true);
      expect(failedState.hasUnsavedChanges).toBe(true);
      expect(failedState.isConflict).toBe(false);
      expect(failedState.unsavedSession?.sessionId).toBe('sess-new');
      expect(failedState.activeDbSession?.sessionId).toBe('sess-old');
      expect(failedState.storageNotice?.hasUnsavedChanges).toBe(true);

      // DB still holds untouched old session S1
      const dbSnapshotBeforeRetry = await repo.getActiveSessionSnapshot();
      expect(dbSnapshotBeforeRetry.session?.sessionId).toBe('sess-old');
      expect(dbSnapshotBeforeRetry.session?.currentIndex).toBe(1);

      // Fresh reload from DB before retry restores S1 cleanly without corruption
      const freshCoordinator = createSessionCoordinator(repo);
      const reloaded = await freshCoordinator.hydrateFromDb();
      expect(reloaded.session?.sessionId).toBe('sess-old');
      expect(freshCoordinator.getState().hasUnsavedNewSession).toBe(false);

      // hydrateFromDb on the active coordinator must NOT overwrite unsaved S2
      await coordinator.hydrateFromDb();
      expect(coordinator.getState().hasUnsavedNewSession).toBe(true);
      expect(coordinator.getState().unsavedSession?.sessionId).toBe('sess-new');

      // Continue studying S2 (still failing save)
      const progressedNew = {
        ...newSession,
        currentIndex: 1,
        records: [{ question: setB.questions[0], result: 'incorrect' as const }],
        updatedAt: '2026-12-21T10:05:00.000Z',
      };
      await coordinator.recordProgress(progressedNew);
      expect(coordinator.getState().unsavedSession?.currentIndex).toBe(1);

      // Manual retry after recovery persists the LATEST S2 state into IDB
      failNextSave = false;
      await coordinator.retryPending();

      const recoveredState = coordinator.getState();
      expect(recoveredState.hasUnsavedNewSession).toBe(false);
      expect(recoveredState.hasUnsavedChanges).toBe(false);
      expect(recoveredState.storageNotice).toBeNull();
      expect(recoveredState.activeDbSession?.sessionId).toBe('sess-new');
      expect(recoveredState.activeDbSession?.currentIndex).toBe(1);

      const dbSnapshotAfterRetry = await repo.getActiveSessionSnapshot();
      expect(dbSnapshotAfterRetry.session?.sessionId).toBe('sess-new');
      expect(dbSnapshotAfterRetry.session?.currentIndex).toBe(1);
      expect(dbSnapshotAfterRetry.session?.records).toEqual([
        { questionId: setB.questions[0].id, result: 'incorrect' },
      ]);

      await repo.close();
    });

    it('stops automatic retry on multi-tab conflict during session switch and preserves DB newer session', async () => {
      const repoTabA = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
      const repoTabB = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
      const setA = makeParsedSet('競合問題集', [['Q1', 'A1']]);
      await repoTabA.importQuestionSets([setA]);

      const coordTabA = createSessionCoordinator(repoTabA);
      await coordTabA.hydrateFromDb();

      // Tab B updates DB first, bumping guardRevision to 1
      await repoTabB.saveActiveSession(
        {
          setId: setA.id,
          sessionId: 'sess-tab-b',
          rootSessionId: 'sess-tab-b',
          sourceSessionId: null,
          studyType: 'normal',
          questionIds: [setA.questions[0].id],
          currentIndex: 0,
          records: [],
          startedAt: '2026-12-21T10:00:00.000Z',
        },
        0
      );

      let saveCalls = 0;
      const countingRepo: SessionRepositoryPort = {
        getActiveSessionSnapshot: () => repoTabA.getActiveSessionSnapshot(),
        saveActiveSession: (data, rev) => {
          saveCalls += 1;
          return repoTabA.saveActiveSession(data, rev);
        },
        clearActiveSession: (rev) => repoTabA.clearActiveSession(rev),
        completeStudySession: (input) => repoTabA.completeStudySession(input),
      };
      const coordCounting = createSessionCoordinator(countingRepo);
      await coordCounting.startSession(makeSession(setA, 'sess-tab-a'));

      expect(saveCalls).toBe(1);
      expect(coordCounting.getState().isConflict).toBe(true);
      expect(coordCounting.getState().hasUnsavedNewSession).toBe(true);

      // Next save opportunity & manual retry MUST NOT write to DB
      await coordCounting.recordProgress(makeSession(setA, 'sess-tab-a', { currentIndex: 1 }));
      await coordCounting.retryPending();
      expect(saveCalls).toBe(1);

      // Tab B's DB session must remain untouched
      const dbSnap = await repoTabB.getActiveSessionSnapshot();
      expect(dbSnap.session?.sessionId).toBe('sess-tab-b');

      // Explicit reloadLatest loads Tab B's state and clears conflict
      await coordCounting.reloadLatest();
      expect(coordCounting.getState().isConflict).toBe(false);
      expect(coordCounting.getState().hasUnsavedChanges).toBe(false);
      expect(coordCounting.getState().activeDbSession?.sessionId).toBe('sess-tab-b');

      await repoTabA.close();
      await repoTabB.close();
    });

    it('explicit discard removes only unsaved new session and leaves old DB session intact', async () => {
      const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
      const setA = makeParsedSet('保持テスト', [['Q1', 'A1']]);
      await repo.importQuestionSets([setA]);

      let failSave = false;
      const wrappedRepo: SessionRepositoryPort = {
        getActiveSessionSnapshot: () => repo.getActiveSessionSnapshot(),
        saveActiveSession: (data, rev) => {
          if (failSave) {
            return Promise.reject(new StorageError('TX_FAILED', '保存失敗'));
          }
          return repo.saveActiveSession(data, rev);
        },
        clearActiveSession: (rev) => repo.clearActiveSession(rev),
        completeStudySession: (input) => repo.completeStudySession(input),
      };

      const coordinator = createSessionCoordinator(wrappedRepo);
      await coordinator.startSession(makeSession(setA, 'sess-saved'));

      failSave = true;
      await coordinator.startSession(makeSession(setA, 'sess-unsaved'));
      expect(coordinator.getState().hasUnsavedNewSession).toBe(true);

      coordinator.discardUnsavedState();
      expect(coordinator.getState().hasUnsavedNewSession).toBe(false);
      expect(coordinator.getState().hasUnsavedChanges).toBe(false);
      expect(coordinator.getState().activeDbSession?.sessionId).toBe('sess-saved');

      const dbSnap = await repo.getActiveSessionSnapshot();
      expect(dbSnap.session?.sessionId).toBe('sess-saved');
      await repo.close();
    });
  });

  // =========================================================================
  // R02: 学習完了時の履歴保存失敗対策
  // =========================================================================
  describe('R02: completion history save failure handling', () => {
    it('tracks unsaved completion result, retries once to commit history & clear active session atomically, and prevents duplicates', async () => {
      const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
      const set = makeParsedSet('完了テスト', [
        ['Q1', 'A1'],
        ['Q2', 'A2'],
      ]);
      await repo.importQuestionSets([set]);

      let failComplete = false;
      let completeCalls = 0;
      const wrappedRepo: SessionRepositoryPort = {
        getActiveSessionSnapshot: () => repo.getActiveSessionSnapshot(),
        saveActiveSession: (data, rev) => repo.saveActiveSession(data, rev),
        clearActiveSession: (rev) => repo.clearActiveSession(rev),
        completeStudySession: (input) => {
          completeCalls += 1;
          if (failComplete) {
            return Promise.reject(
              new StorageError('QUOTA_EXCEEDED', '容量不足で履歴を保存できませんでした。')
            );
          }
          return repo.completeStudySession(input);
        },
      };

      const coordinator = createSessionCoordinator(wrappedRepo);
      await coordinator.startSession(makeSession(set, 'sess-complete-1'));

      failComplete = true;
      const completionInput = {
        setId: set.id,
        sessionId: 'sess-complete-1',
        rootSessionId: 'sess-complete-1',
        sourceSessionId: null,
        studyType: 'normal' as const,
        startedAt: '2026-12-21T10:00:00.000Z',
        completedAt: '2026-12-21T10:02:00.000Z',
        items: [
          { questionId: set.questions[0].id, result: 'correct' as const },
          { questionId: set.questions[1].id, result: 'incorrect' as const },
        ],
      };

      await coordinator.completeSession(completionInput);
      // Repeated completion call for the same sessionId is ignored
      await coordinator.completeSession(completionInput);
      expect(completeCalls).toBe(1);

      const failedState = coordinator.getState();
      expect(failedState.completionStatus).toBe('unsaved');
      expect(failedState.hasPendingCompletion).toBe(true);
      expect(failedState.hasUnsavedChanges).toBe(true);
      expect(failedState.isConflict).toBe(false);

      // History must still be empty and active session must still exist in IDB
      expect(await repo.getHistoryForSet(set.id)).toHaveLength(0);
      expect((await repo.getActiveSessionSnapshot()).session?.sessionId).toBe(
        'sess-complete-1'
      );

      // Retry after recovery succeeds once
      failComplete = false;
      await coordinator.retryPending();

      const savedState = coordinator.getState();
      expect(savedState.completionStatus).toBe('saved');
      expect(savedState.hasPendingCompletion).toBe(false);
      expect(savedState.hasUnsavedChanges).toBe(false);
      expect(savedState.activeDbSession).toBeNull();

      // History has exactly 1 record and active session is deleted atomically
      const histories = await repo.getHistoryForSet(set.id);
      expect(histories).toHaveLength(1);
      expect(histories[0].sessionId).toBe('sess-complete-1');
      expect(histories[0].correctCount).toBe(1);
      expect(histories[0].incorrectCount).toBe(1);
      expect((await repo.getActiveSessionSnapshot()).session).toBeNull();

      // Calling completeSession again after save must not duplicate history
      await coordinator.completeSession(completionInput);
      expect(await repo.getHistoryForSet(set.id)).toHaveLength(1);
      await repo.close();
    });

    it('stops retry on ConflictError during completion without overwriting newer DB state', async () => {
      const repoTabA = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
      const repoTabB = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
      const set = makeParsedSet('完了競合', [['Q1', 'A1']]);
      await repoTabA.importQuestionSets([set]);

      const coordTabA = createSessionCoordinator(repoTabA);
      await coordTabA.startSession(makeSession(set, 'sess-a'));

      // Tab B overwrites active session in DB
      await repoTabB.saveActiveSession(
        {
          setId: set.id,
          sessionId: 'sess-b-newer',
          rootSessionId: 'sess-b-newer',
          sourceSessionId: null,
          studyType: 'normal',
          questionIds: [set.questions[0].id],
          currentIndex: 0,
          records: [],
          startedAt: '2026-12-21T10:01:00.000Z',
        },
        coordTabA.getState().guardRevision
      );

      let completeAttempts = 0;
      const wrappedRepoA: SessionRepositoryPort = {
        getActiveSessionSnapshot: () => repoTabA.getActiveSessionSnapshot(),
        saveActiveSession: (data, rev) => repoTabA.saveActiveSession(data, rev),
        clearActiveSession: (rev) => repoTabA.clearActiveSession(rev),
        completeStudySession: (input) => {
          completeAttempts += 1;
          return repoTabA.completeStudySession(input);
        },
      };
      const coordWrap = createSessionCoordinator(wrappedRepoA);
      await coordWrap.completeSession({
        setId: set.id,
        sessionId: 'sess-a',
        rootSessionId: 'sess-a',
        sourceSessionId: null,
        studyType: 'normal',
        startedAt: '2026-12-21T10:00:00.000Z',
        items: [{ questionId: set.questions[0].id, result: 'correct' }],
      });

      expect(completeAttempts).toBe(1);
      expect(coordWrap.getState().completionStatus).toBe('conflict');
      expect(coordWrap.getState().isConflict).toBe(true);
      expect(coordWrap.getState().hasUnsavedChanges).toBe(true);

      // Retry must be blocked on conflict
      await coordWrap.retryPending();
      expect(completeAttempts).toBe(1);

      // History was not written and Tab B's newer session remains intact
      expect(await repoTabB.getHistoryForSet(set.id)).toHaveLength(0);
      expect((await repoTabB.getActiveSessionSnapshot()).session?.sessionId).toBe(
        'sess-b-newer'
      );

      await repoTabA.close();
      await repoTabB.close();
    });
  });

  // =========================================================================
  // R03: 旧データ移行時の部分欠損防止
  // =========================================================================
  describe('R03: legacy migration all-or-nothing integrity', () => {
    it('aborts entire migration without writing valid items or deleting localStorage if one item is invalid', async () => {
      const mixedPayload = [
        {
          id: 'valid-1',
          name: '正常な問題集',
          importedAt: '2026-01-01T00:00:00.000Z',
          questions: [{ id: 'q1', questionText: 'Q1', answerText: 'A1' }],
        },
        {
          id: 'invalid-2',
          name: '壊れた問題集',
          importedAt: '2026-01-02T00:00:00.000Z',
          questions: [{ id: 'q2', questionText: '', answerText: 'A2' }],
        },
      ];
      const rawJson = JSON.stringify(mixedPayload);
      const storage = createMemoryStorage({ [LEGACY_STORAGE_KEY]: rawJson });
      const repo = createStudyRepository({
        dbName,
        indexedDb: idb,
        localStorage: storage,
      });

      await expect(repo.migrateLegacyQuestionSets()).rejects.toBeInstanceOf(
        StorageError
      );

      // Nothing written to IDB, no migration marker, localStorage preserved verbatim
      expect(await repo.getQuestionSets()).toHaveLength(0);
      expect(storage.getItem(LEGACY_STORAGE_KEY)).toBe(rawJson);

      const db = await repo.getDb();
      const tx = db.transaction(STORE_META, 'readonly');
      const marker = await requestToPromise(
        tx.objectStore(STORE_META).get('legacy_migration_v1')
      );
      await waitForTransaction(tx);
      expect(marker).toBeUndefined();

      await repo.close();
    });

    it('aborts migration and preserves localStorage when root JSON is not an array', async () => {
      const rawJson = JSON.stringify({ notAnArray: true });
      const storage = createMemoryStorage({ [LEGACY_STORAGE_KEY]: rawJson });
      const repo = createStudyRepository({
        dbName,
        indexedDb: idb,
        localStorage: storage,
      });

      await expect(repo.migrateLegacyQuestionSets()).rejects.toBeInstanceOf(
        StorageError
      );
      expect(await repo.getQuestionSets()).toHaveLength(0);
      expect(storage.getItem(LEGACY_STORAGE_KEY)).toBe(rawJson);
      await repo.close();
    });

    it('aborts migration and preserves localStorage when duplicate legacy IDs exist', async () => {
      const rawJson = JSON.stringify([
        {
          id: 'dup-id',
          name: '問題集1',
          questions: [{ questionText: 'Q1', answerText: 'A1' }],
        },
        {
          id: 'dup-id',
          name: '問題集2',
          questions: [{ questionText: 'Q2', answerText: 'A2' }],
        },
      ]);
      const storage = createMemoryStorage({ [LEGACY_STORAGE_KEY]: rawJson });
      const repo = createStudyRepository({
        dbName,
        indexedDb: idb,
        localStorage: storage,
      });

      await expect(repo.migrateLegacyQuestionSets()).rejects.toBeInstanceOf(
        StorageError
      );
      expect(await repo.getQuestionSets()).toHaveLength(0);
      expect(storage.getItem(LEGACY_STORAGE_KEY)).toBe(rawJson);
      await repo.close();
    });

    it('stays idempotent when migration runs repeatedly and never removes localStorage until commit', async () => {
      const rawJson = JSON.stringify([
        {
          id: 'leg-a',
          name: '旧A',
          lastResult: { correct: 1, incorrect: 0, skipped: 0, total: 1 },
          questions: [{ id: 'qa1', questionText: 'QA', answerText: 'AA' }],
        },
        {
          id: 'leg-b',
          name: '旧B',
          questions: [{ id: 'qb1', questionText: 'QB', answerText: 'AB' }],
        },
      ]);

      // Simulate removeItem failing on first run after IDB commit
      let allowRemove = false;
      const map = new Map([[LEGACY_STORAGE_KEY, rawJson]]);
      const flakeyStorage = {
        getItem: (k: string) => map.get(k) ?? null,
        removeItem: (k: string) => {
          if (!allowRemove) {
            throw new Error('blocked');
          }
          map.delete(k);
        },
      };

      const repo = createStudyRepository({
        dbName,
        indexedDb: idb,
        localStorage: flakeyStorage,
      });

      const first = await repo.migrateLegacyQuestionSets();
      expect(first.migratedCount).toBe(2);
      expect(first.alreadyMigrated).toBe(false);
      // Key remained due to removeItem error, but IDB committed both sets without lastResult
      expect(map.get(LEGACY_STORAGE_KEY)).toBe(rawJson);
      const setsAfterFirst = await repo.getQuestionSets();
      expect(setsAfterFirst).toHaveLength(2);
      expect(setsAfterFirst.every((s) => !('lastResult' in s))).toBe(true);

      // Re-run migration: must be idempotent (0 duplicates) and clean up stale localStorage
      allowRemove = true;
      const second = await repo.migrateLegacyQuestionSets();
      expect(second.alreadyMigrated).toBe(true);
      expect(second.migratedCount).toBe(0);
      expect(map.has(LEGACY_STORAGE_KEY)).toBe(false);
      expect(await repo.getQuestionSets()).toHaveLength(2);
      await repo.close();
    });
  });
});
