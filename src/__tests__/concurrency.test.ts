import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseQuestionSetJson } from '../domain/questionSet';
import type { ActiveSessionRecord, StudySession } from '../domain/types';
import { ConflictError, StorageError } from '../storage/database';
import { createStudyRepository } from '../storage/repository';
import {
  createSessionCoordinator,
  type SessionRepositoryPort,
} from '../storage/sessionCoordinator';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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
  const now = '2026-12-21T12:00:00.000Z';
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

describe('R04: Async save queue & discard/switch/delete concurrency tests', () => {
  let idb: IDBFactory;
  let dbName: string;

  beforeEach(() => {
    idb = new IDBFactory();
    dbName = `r04_db_${Math.random().toString(36).slice(2, 10)}`;
  });

  // 1. Discard while save is in-flight
  it('does not reflect an in-flight save into state after discardUnsavedState(), and cleans up committed discard when requested', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('破棄競合', [['Q1', 'A1']]);
    await repo.importQuestionSets([set]);

    const saveGate = createDeferred<ActiveSessionRecord>();
    let savedCallbackCount = 0;

    const wrappedRepo: SessionRepositoryPort = {
      getActiveSessionSnapshot: () => repo.getActiveSessionSnapshot(),
      saveActiveSession: async (data, rev) => {
        const committed = await repo.saveActiveSession(data, rev);
        // Hold resolution until test explicitly releases it
        await saveGate.promise;
        return committed;
      },
      clearActiveSession: (rev) => repo.clearActiveSession(rev),
      completeStudySession: (input) => repo.completeStudySession(input),
    };

    const coordinator = createSessionCoordinator(wrappedRepo, {
      onSessionSaved: () => {
        savedCallbackCount += 1;
      },
    });

    const savePromise = coordinator.startSession(makeSession(set, 'sess-discarded'));
    // Wait a tick so saveActiveSession actually starts in-flight
    await Promise.resolve();
    await Promise.resolve();

    // User discards while save is still in-flight (with DB cleanup enabled)
    coordinator.discardUnsavedState({ cleanupIfCommitted: true });
    expect(coordinator.getState().unsavedSession).toBeNull();
    expect(coordinator.getState().storageNotice).toBeNull();

    // Release delayed save completion AFTER discard
    saveGate.resolve({
      key: 'current',
      setId: set.id,
      sessionId: 'sess-discarded',
      rootSessionId: 'sess-discarded',
      sourceSessionId: null,
      studyType: 'normal',
      questionIds: [set.questions[0].id],
      currentIndex: 0,
      records: [],
      startedAt: '2026-12-21T12:00:00.000Z',
      updatedAt: '2026-12-21T12:00:00.000Z',
      revision: 1,
    });
    await savePromise;
    await coordinator.waitForQueue();

    // Discarded session must NOT resurrect into state or trigger onSessionSaved
    expect(savedCallbackCount).toBe(0);
    expect(coordinator.getState().activeDbSession).toBeNull();
    expect(coordinator.getState().unsavedSession).toBeNull();
    expect(coordinator.getState().storageNotice).toBeNull();
    // Because DB commit had already happened before discard resolved, cleanup deleted it cleanly
    expect((await repo.getActiveSessionSnapshot()).session).toBeNull();
    expect(coordinator.getState().guardRevision).toBe(2);
    await repo.close();
  });

  // 2. Switch to S2 while S1 save is in-flight (both error & success paths)
  it('prevents an in-flight S1 save failure from polluting S2 and preserves S2 cleanly', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const setA = makeParsedSet('切替A', [['QA', 'AA']]);
    const setB = makeParsedSet('切替B', [['QB', 'AB']]);
    await repo.importQuestionSets([setA, setB]);

    const s1Gate = createDeferred<void>();
    const savedSessionIds: string[] = [];

    const wrappedRepo: SessionRepositoryPort = {
      getActiveSessionSnapshot: () => repo.getActiveSessionSnapshot(),
      saveActiveSession: async (data, rev) => {
        if (data.sessionId === 'sess-1') {
          await s1Gate.promise;
          throw new StorageError('TX_FAILED', '古いS1の一時保存失敗');
        }
        return repo.saveActiveSession(data, rev);
      },
      clearActiveSession: (rev) => repo.clearActiveSession(rev),
      completeStudySession: (input) => repo.completeStudySession(input),
    };

    const coordinator = createSessionCoordinator(wrappedRepo, {
      onSessionSaved: (saved) => savedSessionIds.push(saved.sessionId),
    });

    const p1 = coordinator.startSession(makeSession(setA, 'sess-1'));
    await Promise.resolve();
    // Switch to S2 while S1 is still in-flight
    const p2 = coordinator.startSession(makeSession(setB, 'sess-2'));

    // Release S1 so it rejects AFTER S2 was already started
    s1Gate.resolve();
    await Promise.all([p1, p2]);

    const finalState = coordinator.getState();
    expect(finalState.activeDbSession?.sessionId).toBe('sess-2');
    expect(finalState.unsavedSession).toBeNull();
    expect(finalState.storageNotice).toBeNull();
    expect(finalState.isConflict).toBe(false);
    expect(savedSessionIds).toEqual(['sess-2']);
    expect((await repo.getActiveSessionSnapshot()).session?.sessionId).toBe('sess-2');
    await repo.close();
  });

  // 3. Delete active DB session while save is in-flight
  it('serializes clearActiveDbSession behind an in-flight save and removes committed data without conflict', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('削除競合', [['Q1', 'A1']]);
    await repo.importQuestionSets([set]);

    const s1Gate = createDeferred<void>();
    const wrappedRepo: SessionRepositoryPort = {
      getActiveSessionSnapshot: () => repo.getActiveSessionSnapshot(),
      saveActiveSession: async (data, rev) => {
        await s1Gate.promise;
        return repo.saveActiveSession(data, rev);
      },
      clearActiveSession: (rev) => repo.clearActiveSession(rev),
      completeStudySession: (input) => repo.completeStudySession(input),
    };

    const coordinator = createSessionCoordinator(wrappedRepo);
    const pSave = coordinator.startSession(makeSession(set, 'sess-to-clear'));
    await Promise.resolve();
    await Promise.resolve();

    // Clear DB session while save is still in-flight
    const pClear = coordinator.clearActiveDbSession();

    // Release in-flight save AFTER clear was requested
    s1Gate.resolve();
    await pSave;
    const clearResult = await pClear;

    expect(clearResult.ok).toBe(true);
    expect(coordinator.getState().activeDbSession).toBeNull();
    expect(coordinator.getState().unsavedSession).toBeNull();
    expect(coordinator.getState().storageNotice).toBeNull();
    expect(coordinator.getState().isConflict).toBe(false);

    const dbSnap = await repo.getActiveSessionSnapshot();
    expect(dbSnap.session).toBeNull();
    expect(coordinator.getState().guardRevision).toBe(dbSnap.guardRevision);
    await repo.close();
  });

  // 4. Delete question set while save for that set is in-flight
  it('prevents resurrecting active session when question set is deleted during an in-flight save', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const setA = makeParsedSet('削除対象問題集', [['QA', 'AA']]);
    await repo.importQuestionSets([setA]);

    const saveGate = createDeferred<void>();
    const savedIds: string[] = [];

    const wrappedRepo: SessionRepositoryPort = {
      getActiveSessionSnapshot: () => repo.getActiveSessionSnapshot(),
      saveActiveSession: async (data, rev) => {
        await saveGate.promise;
        return repo.saveActiveSession(data, rev);
      },
      clearActiveSession: (rev) => repo.clearActiveSession(rev),
      completeStudySession: (input) => repo.completeStudySession(input),
    };

    const coordinator = createSessionCoordinator(wrappedRepo, {
      onSessionSaved: (saved) => savedIds.push(saved.sessionId),
    });

    const pSave = coordinator.startSession(makeSession(setA, 'sess-deleted-set'));
    await Promise.resolve();
    await Promise.resolve();

    const pDelete = coordinator.deleteQuestionSet(setA.id, () =>
      repo.deleteQuestionSet(setA.id)
    );

    // Release the save AFTER delete was requested
    saveGate.resolve();
    await pSave;
    const deleteRes = await pDelete;

    expect(deleteRes.deletedActiveSession).toBe(true);
    expect(savedIds).toHaveLength(0);
    expect(coordinator.getState().activeDbSession).toBeNull();
    expect(coordinator.getState().unsavedSession).toBeNull();
    expect(coordinator.getState().storageNotice).toBeNull();
    expect(await repo.getQuestionSetById(setA.id)).toBeNull();
    expect((await repo.getActiveSessionSnapshot()).session).toBeNull();
    await repo.close();
  });

  // 5. Old save commits, then new session save fails
  it('tracks committed old session truthfully when old save succeeds and subsequent new session save fails', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const setA = makeParsedSet('旧問題集', [['QA', 'AA']]);
    const setB = makeParsedSet('新問題集', [['QB', 'AB']]);
    await repo.importQuestionSets([setA, setB]);

    const s1Gate = createDeferred<void>();
    let failS2 = true;

    const wrappedRepo: SessionRepositoryPort = {
      getActiveSessionSnapshot: () => repo.getActiveSessionSnapshot(),
      saveActiveSession: async (data, rev) => {
        if (data.sessionId === 'sess-old') {
          await s1Gate.promise;
          return repo.saveActiveSession(data, rev);
        }
        if (failS2) {
          throw new StorageError('QUOTA_EXCEEDED', '容量不足でS2を保存できませんでした');
        }
        return repo.saveActiveSession(data, rev);
      },
      clearActiveSession: (rev) => repo.clearActiveSession(rev),
      completeStudySession: (input) => repo.completeStudySession(input),
    };

    const coordinator = createSessionCoordinator(wrappedRepo);
    const p1 = coordinator.startSession(makeSession(setA, 'sess-old'));
    await Promise.resolve();
    const p2 = coordinator.startSession(makeSession(setB, 'sess-new'));

    s1Gate.resolve();
    await Promise.all([p1, p2]);

    const midState = coordinator.getState();
    // DB actually holds sess-old (rev=1), memory holds unsaved sess-new
    expect(midState.activeDbSession?.sessionId).toBe('sess-old');
    expect(midState.guardRevision).toBe(1);
    expect(midState.hasUnsavedNewSession).toBe(true);
    expect(midState.unsavedSession?.sessionId).toBe('sess-new');
    expect(midState.storageNotice?.hasUnsavedChanges).toBe(true);
    expect((await repo.getActiveSessionSnapshot()).session?.sessionId).toBe('sess-old');

    // Retrying S2 now succeeds cleanly using committed revision 1 -> 2
    failS2 = false;
    await coordinator.retryPending();
    expect(coordinator.getState().hasUnsavedNewSession).toBe(false);
    expect(coordinator.getState().activeDbSession?.sessionId).toBe('sess-new');
    expect(coordinator.getState().guardRevision).toBe(2);
    expect((await repo.getActiveSessionSnapshot()).session?.sessionId).toBe('sess-new');
    await repo.close();
  });

  // 6. Save immediately followed by completion does not duplicate history
  it('serializes in-flight progress save before completion and stores exactly one history entry', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('連続完了', [
      ['Q1', 'A1'],
      ['Q2', 'A2'],
    ]);
    await repo.importQuestionSets([set]);

    const saveGate = createDeferred<void>();
    const wrappedRepo: SessionRepositoryPort = {
      getActiveSessionSnapshot: () => repo.getActiveSessionSnapshot(),
      saveActiveSession: async (data, rev) => {
        await saveGate.promise;
        return repo.saveActiveSession(data, rev);
      },
      clearActiveSession: (rev) => repo.clearActiveSession(rev),
      completeStudySession: (input) => repo.completeStudySession(input),
    };

    const coordinator = createSessionCoordinator(wrappedRepo);
    const pSave = coordinator.startSession(
      makeSession(set, 'sess-seq', {
        currentIndex: 1,
        records: [{ question: set.questions[0], result: 'correct' }],
      })
    );
    await Promise.resolve();

    const completionInput = {
      setId: set.id,
      sessionId: 'sess-seq',
      rootSessionId: 'sess-seq',
      sourceSessionId: null,
      studyType: 'normal' as const,
      startedAt: '2026-12-21T12:00:00.000Z',
      completedAt: '2026-12-21T12:01:00.000Z',
      items: [
        { questionId: set.questions[0].id, result: 'correct' as const },
        { questionId: set.questions[1].id, result: 'skipped' as const },
      ],
    };

    const pComplete1 = coordinator.completeSession(completionInput);
    const pComplete2 = coordinator.completeSession(completionInput);

    // Release earlier progress save so completion runs strictly afterwards
    saveGate.resolve();
    await Promise.all([pSave, pComplete1, pComplete2]);

    expect(coordinator.getState().completionStatus).toBe('saved');
    expect(coordinator.getState().activeDbSession).toBeNull();
    const histories = await repo.getHistoryForSet(set.id);
    expect(histories).toHaveLength(1);
    expect(histories[0].sessionId).toBe('sess-seq');
    expect((await repo.getActiveSessionSnapshot()).session).toBeNull();
    await repo.close();
  });

  // 7. Inverted Promise completion order & stale ConflictError isolation
  it('keeps state consistent even when an older discarded completion rejects with ConflictError after a newer session starts', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('順序逆転', [['Q1', 'A1']]);
    await repo.importQuestionSets([set]);

    const oldCompleteGate = createDeferred<void>();
    const wrappedRepo: SessionRepositoryPort = {
      getActiveSessionSnapshot: () => repo.getActiveSessionSnapshot(),
      saveActiveSession: (data, rev) => repo.saveActiveSession(data, rev),
      clearActiveSession: (rev) => repo.clearActiveSession(rev),
      completeStudySession: async (input) => {
        if (input.sessionId === 'sess-old-complete') {
          await oldCompleteGate.promise;
          throw new ConflictError('古い完了処理の競合エラー', {
            expectedRevision: input.expectedRevision,
            actualRevision: input.expectedRevision + 1,
            scope: 'active_session',
          });
        }
        return repo.completeStudySession(input);
      },
    };

    const coordinator = createSessionCoordinator(wrappedRepo);
    const pOldComplete = coordinator.completeSession({
      setId: set.id,
      sessionId: 'sess-old-complete',
      rootSessionId: 'sess-old-complete',
      sourceSessionId: null,
      studyType: 'normal',
      startedAt: '2026-12-21T12:00:00.000Z',
      items: [{ questionId: set.questions[0].id, result: 'correct' }],
    });
    await Promise.resolve();

    // User switches to a new session while old completion is still pending
    const pNewStart = coordinator.startSession(makeSession(set, 'sess-fresh'));

    // Now the older completion fails with ConflictError
    oldCompleteGate.resolve();
    await Promise.all([pOldComplete, pNewStart]);

    // The stale ConflictError must NOT taint the fresh session
    const state = coordinator.getState();
    expect(state.isConflict).toBe(false);
    expect(state.storageNotice).toBeNull();
    expect(state.completionStatus).toBe('idle');
    expect(state.activeDbSession?.sessionId).toBe('sess-fresh');
    expect((await repo.getActiveSessionSnapshot()).session?.sessionId).toBe(
      'sess-fresh'
    );
    await repo.close();
  });
});
