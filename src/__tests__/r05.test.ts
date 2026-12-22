import { IDBFactory } from 'fake-indexeddb';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { formatAccuracy } from '../components/HistoryScreen';
import { HomeScreen } from '../components/HomeScreen';
import { parseQuestionSetJson } from '../domain/questionSet';
import type { StudySession } from '../domain/types';
import {
  STORE_ACTIVE_SESSION,
  STORE_HISTORY,
  StorageError,
  waitForTransaction,
} from '../storage/database';
import { createStudyRepository } from '../storage/repository';
import {
  createSessionCoordinator,
  type SessionRepositoryPort,
} from '../storage/sessionCoordinator';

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
  const now = '2026-12-21T14:00:00.000Z';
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

describe('R05: Remove resume & save interrupted study history', () => {
  let idb: IDBFactory;
  let dbName: string;

  beforeEach(() => {
    idb = new IDBFactory();
    dbName = `r05_db_${Math.random().toString(36).slice(2, 10)}`;
  });

  // 1. Exiting with 0 answered questions creates no history and clears active session
  it('1. creates no history and clears active session when exiting with 0 answers', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('0件終了', [
      ['Q1', 'A1'],
      ['Q2', 'A2'],
    ]);
    await repo.importQuestionSets([set]);

    const coordinator = createSessionCoordinator(repo);
    await coordinator.startSession(makeSession(set, 'sess-zero'));
    expect((await repo.getActiveSessionSnapshot()).session?.sessionId).toBe(
      'sess-zero'
    );

    const cleared = await coordinator.clearActiveDbSession();
    expect(cleared.ok).toBe(true);
    expect(coordinator.getState().hasPendingClear).toBe(false);
    expect(coordinator.getState().isClearing).toBe(false);
    expect(coordinator.getState().hasUnsavedChanges).toBe(false);
    expect(coordinator.getState().storageNotice).toBeNull();
    expect((await repo.getActiveSessionSnapshot()).session).toBeNull();
    expect(await repo.getHistoryForSet(set.id)).toHaveLength(0);
    await repo.close();
  });

  // 2, 3, 4. Exiting with 1+ answers records interrupted history with accurate counts and excludes unanswered
  it('2-4. saves interrupted history with correct/incorrect/skipped counts and excludes unanswered questions', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('途中終了テスト', [
      ['Q1', 'A1'],
      ['Q2', 'A2'],
      ['Q3', 'A3'],
      ['Q4', 'A4'],
      ['Q5', 'A5'],
    ]);
    await repo.importQuestionSets([set]);

    const coordinator = createSessionCoordinator(repo);
    await coordinator.startSession(makeSession(set, 'sess-int-1'));

    await coordinator.completeSession({
      setId: set.id,
      sessionId: 'sess-int-1',
      rootSessionId: 'sess-int-1',
      sourceSessionId: null,
      studyType: 'normal',
      outcome: 'interrupted',
      totalCount: 5,
      startedAt: '2026-12-21T14:00:00.000Z',
      completedAt: '2026-12-21T14:02:00.000Z',
      items: [
        { questionId: set.questions[0].id, result: 'correct' },
        { questionId: set.questions[1].id, result: 'incorrect' },
        { questionId: set.questions[2].id, result: 'skipped' },
      ],
    });

    expect(coordinator.getState().completionStatus).toBe('saved');
    expect((await repo.getActiveSessionSnapshot()).session).toBeNull();

    const histories = await repo.getHistoryForSet(set.id);
    expect(histories).toHaveLength(1);
    const h = histories[0];
    expect(h.outcome).toBe('interrupted');
    expect(h.studyType).toBe('normal');
    expect(h.totalCount).toBe(5);
    expect(h.answeredCount).toBe(3);
    expect(h.correctCount).toBe(1);
    expect(h.incorrectCount).toBe(1);
    expect(h.skippedCount).toBe(1);
    expect(h.correctCount + h.incorrectCount + h.skippedCount).toBe(h.answeredCount);
    expect(h.items).toHaveLength(3);
    // Accuracy denominator must be answeredCount (3), not totalCount (5)
    expect(formatAccuracy(h.correctCount, h.answeredCount)).toBe('33%');
    await repo.close();
  });

  // 5 & 6. Interrupted review maintains lineage and allows launching a follow-up review from missed items
  it('5-6. preserves rootSessionId/sourceSessionId for interrupted review and supports review from interrupted history', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('復習途中終了', [
      ['Q1', 'A1'],
      ['Q2', 'A2'],
      ['Q3', 'A3'],
    ]);
    await repo.importQuestionSets([set]);

    const root = await repo.completeStudySession({
      setId: set.id,
      sessionId: 'root-1',
      rootSessionId: 'root-1',
      sourceSessionId: null,
      studyType: 'normal',
      outcome: 'interrupted',
      totalCount: 3,
      startedAt: '2026-12-21T13:00:00.000Z',
      completedAt: '2026-12-21T13:01:00.000Z',
      items: [
        { questionId: set.questions[0].id, result: 'incorrect' },
        { questionId: set.questions[1].id, result: 'skipped' },
      ],
      expectedRevision: 0,
    });

    // Launch review from interrupted root history's missed items
    const qMap = new Map(set.questions.map((q) => [q.id, q]));
    const missedIds = root.history.items
      .filter((i) => i.result === 'incorrect' || i.result === 'skipped')
      .map((i) => i.questionId);
    expect(missedIds.map((id) => qMap.get(id)?.questionText)).toEqual(['Q1', 'Q2']);

    const interruptedReview = await repo.completeStudySession({
      setId: set.id,
      sessionId: 'rev-int-1',
      rootSessionId: root.history.rootSessionId,
      sourceSessionId: root.history.sessionId,
      studyType: 'review',
      outcome: 'interrupted',
      totalCount: missedIds.length,
      startedAt: '2026-12-21T13:10:00.000Z',
      completedAt: '2026-12-21T13:11:00.000Z',
      items: [{ questionId: missedIds[0], result: 'correct' }],
      expectedRevision: root.guardRevision,
    });

    expect(interruptedReview.history.outcome).toBe('interrupted');
    expect(interruptedReview.history.studyType).toBe('review');
    expect(interruptedReview.history.rootSessionId).toBe('root-1');
    expect(interruptedReview.history.sourceSessionId).toBe('root-1');
    expect(interruptedReview.history.answeredCount).toBe(1);
    expect(interruptedReview.history.totalCount).toBe(2);
    await repo.close();
  });

  // 7 & 8. Interrupted save failure + retry + double-execution guard
  it('7-8. handles interrupted save failure with retry and prevents duplicate registration', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('失敗と二重防止', [
      ['Q1', 'A1'],
      ['Q2', 'A2'],
    ]);
    await repo.importQuestionSets([set]);

    let failOnce = true;
    let callCount = 0;
    const wrappedRepo: SessionRepositoryPort = {
      getActiveSessionSnapshot: () => repo.getActiveSessionSnapshot(),
      saveActiveSession: (data, rev) => repo.saveActiveSession(data, rev),
      clearActiveSession: (rev) => repo.clearActiveSession(rev),
      completeStudySession: (input) => {
        callCount += 1;
        if (failOnce) {
          failOnce = false;
          return Promise.reject(
            new StorageError('QUOTA_EXCEEDED', '容量不足で途中終了履歴を保存できませんでした')
          );
        }
        return repo.completeStudySession(input);
      },
    };

    const coordinator = createSessionCoordinator(wrappedRepo);
    await coordinator.startSession(makeSession(set, 'sess-retry-int'));

    const payload = {
      setId: set.id,
      sessionId: 'sess-retry-int',
      rootSessionId: 'sess-retry-int',
      sourceSessionId: null,
      studyType: 'normal' as const,
      outcome: 'interrupted' as const,
      totalCount: 2,
      startedAt: '2026-12-21T14:00:00.000Z',
      items: [{ questionId: set.questions[0].id, result: 'correct' as const }],
    };

    await coordinator.completeSession(payload);
    // Double call ignored
    await coordinator.completeSession(payload);
    expect(callCount).toBe(1);
    expect(coordinator.getState().completionStatus).toBe('unsaved');
    expect(await repo.getHistoryForSet(set.id)).toHaveLength(0);

    // Retry commits exactly 1 interrupted history and deletes active session
    await coordinator.retryPending();
    expect(coordinator.getState().completionStatus).toBe('saved');
    const histories = await repo.getHistoryForSet(set.id);
    expect(histories).toHaveLength(1);
    expect(histories[0].outcome).toBe('interrupted');
    expect((await repo.getActiveSessionSnapshot()).session).toBeNull();
    await repo.close();
  });

  // 9. Startup recovery converts leftover activeSession (1+ answers) into interrupted history and clears 0-answer leftover
  it('9. converts leftover active session into interrupted history on next startup and clears empty leftover', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('再起動確定', [
      ['Q1', 'A1'],
      ['Q2', 'A2'],
      ['Q3', 'A3'],
    ]);
    await repo.importQuestionSets([set]);

    // Simulate crash after 2 answers saved
    await repo.saveActiveSession(
      {
        setId: set.id,
        sessionId: 'crashed-sess',
        rootSessionId: 'crashed-sess',
        sourceSessionId: null,
        studyType: 'normal',
        questionIds: set.questions.map((q) => q.id),
        currentIndex: 2,
        records: [
          { questionId: set.questions[0].id, result: 'correct' },
          { questionId: set.questions[1].id, result: 'skipped' },
        ],
        startedAt: '2026-12-21T10:00:00.000Z',
      },
      0
    );

    const res = await repo.finalizeLeftoverActiveSession();
    expect(res.status).toBe('finalized_interrupted');
    if (res.status === 'finalized_interrupted') {
      expect(res.history.outcome).toBe('interrupted');
      expect(res.history.totalCount).toBe(3);
      expect(res.history.answeredCount).toBe(2);
      expect(res.history.correctCount).toBe(1);
      expect(res.history.skippedCount).toBe(1);
    }
    expect((await repo.getActiveSessionSnapshot()).session).toBeNull();

    // Simulate crash with 0 answers saved -> cleared without creating history
    const snap = await repo.getActiveSessionSnapshot();
    await repo.saveActiveSession(
      {
        setId: set.id,
        sessionId: 'crashed-empty',
        rootSessionId: 'crashed-empty',
        sourceSessionId: null,
        studyType: 'normal',
        questionIds: set.questions.map((q) => q.id),
        currentIndex: 0,
        records: [],
        startedAt: '2026-12-21T11:00:00.000Z',
      },
      snap.guardRevision
    );
    const emptyRes = await repo.finalizeLeftoverActiveSession();
    expect(emptyRes.status).toBe('cleared_empty');
    expect((await repo.getActiveSessionSnapshot()).session).toBeNull();
    expect(await repo.getHistoryForSet(set.id)).toHaveLength(1);
    await repo.close();
  });

  // 10. Startup conversion failure preserves original activeSession data
  it('10. preserves original activeSession when startup finalization fails', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('起動変換失敗', [
      ['Q1', 'A1'],
      ['Q2', 'A2'],
    ]);
    await repo.importQuestionSets([set]);

    await repo.saveActiveSession(
      {
        setId: set.id,
        sessionId: 'keep-me-sess',
        rootSessionId: 'keep-me-sess',
        sourceSessionId: null,
        studyType: 'normal',
        questionIds: set.questions.map((q) => q.id),
        currentIndex: 1,
        records: [{ questionId: set.questions[0].id, result: 'incorrect' }],
        startedAt: '2026-12-21T10:00:00.000Z',
      },
      0
    );

    // Inject failure into IDB historyStore.add during finalizeLeftoverActiveSession
    const db = await repo.getDb();
    const origTx = db.transaction.bind(db);
    (db as unknown as { transaction: IDBDatabase['transaction'] }).transaction = (
      storeNames,
      mode,
      options
    ) => {
      const tx = origTx(storeNames, mode, options);
      if (mode === 'readwrite') {
        const origObjectStore = tx.objectStore.bind(tx);
        tx.objectStore = (name: string) => {
          const store = origObjectStore(name);
          if (name === STORE_HISTORY) {
            store.add = () => {
              throw new Error('simulated quota failure');
            };
          }
          return store;
        };
      }
      return tx;
    };

    await expect(repo.finalizeLeftoverActiveSession()).rejects.toBeInstanceOf(
      StorageError
    );

    // Restore real transaction method and verify original activeSession is intact
    (db as unknown as { transaction: IDBDatabase['transaction'] }).transaction = origTx;
    const afterFailure = await repo.getActiveSessionSnapshot();
    expect(afterFailure.session?.sessionId).toBe('keep-me-sess');
    expect(await repo.getHistoryForSet(set.id)).toHaveLength(0);

    // Next startup retry succeeds cleanly without data loss
    const retry = await repo.finalizeLeftoverActiveSession();
    expect(retry.status).toBe('finalized_interrupted');
    expect(await repo.getHistoryForSet(set.id)).toHaveLength(1);
    expect((await repo.getActiveSessionSnapshot()).session).toBeNull();
    await repo.close();
  });

  // 11. Simultaneous multi-tab interruption/finalization creates only 1 history
  it('11. prevents duplicate histories when multiple tabs finalize the same active session simultaneously', async () => {
    const repoTabA = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const repoTabB = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('複数タブ同時確定', [
      ['Q1', 'A1'],
      ['Q2', 'A2'],
    ]);
    await repoTabA.importQuestionSets([set]);

    await repoTabA.saveActiveSession(
      {
        setId: set.id,
        sessionId: 'shared-int-sess',
        rootSessionId: 'shared-int-sess',
        sourceSessionId: null,
        studyType: 'normal',
        questionIds: set.questions.map((q) => q.id),
        currentIndex: 1,
        records: [{ questionId: set.questions[0].id, result: 'correct' }],
        startedAt: '2026-12-21T10:00:00.000Z',
      },
      0
    );

    const [resA, resB] = await Promise.all([
      repoTabA.finalizeLeftoverActiveSession(),
      repoTabB.finalizeLeftoverActiveSession(),
    ]);

    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual(['finalized_interrupted', 'none']);
    expect(await repoTabA.getHistoryForSet(set.id)).toHaveLength(1);
    expect((await repoTabA.getActiveSessionSnapshot()).session).toBeNull();

    // Also verify if activeSession is resurrected externally with same sessionId, duplicate is still prevented
    const db = await repoTabA.getDb();
    const tx = db.transaction(STORE_ACTIVE_SESSION, 'readwrite');
    tx.objectStore(STORE_ACTIVE_SESSION).put({
      key: 'current',
      setId: set.id,
      sessionId: 'shared-int-sess',
      rootSessionId: 'shared-int-sess',
      sourceSessionId: null,
      studyType: 'normal',
      questionIds: set.questions.map((q) => q.id),
      currentIndex: 1,
      records: [{ questionId: set.questions[0].id, result: 'correct' }],
      startedAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:05.000Z',
      revision: 99,
    });
    await waitForTransaction(tx);

    const resDup = await repoTabB.finalizeLeftoverActiveSession();
    expect(resDup.status).toBe('already_completed');
    expect(await repoTabA.getHistoryForSet(set.id)).toHaveLength(1);
    await repoTabA.close();
    await repoTabB.close();
  });

  // 12. Legacy v1 completed history without outcome/answeredCount displays normally
  it('12. normalizes legacy v1 history records without outcome or answeredCount as completed', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('旧履歴互換', [
      ['Q1', 'A1'],
      ['Q2', 'A2'],
    ]);
    await repo.importQuestionSets([set]);

    const db = await repo.getDb();
    const tx = db.transaction(STORE_HISTORY, 'readwrite');
    tx.objectStore(STORE_HISTORY).add({
      id: 'legacy-hist-1',
      setId: set.id,
      sessionId: 'legacy-sess-1',
      rootSessionId: 'legacy-sess-1',
      sourceSessionId: null,
      studyType: 'normal',
      startedAt: '2026-10-01T00:00:00.000Z',
      completedAt: '2026-10-01T00:05:00.000Z',
      totalCount: 2,
      correctCount: 1,
      incorrectCount: 1,
      skippedCount: 0,
      items: [
        { questionId: set.questions[0].id, result: 'correct' },
        { questionId: set.questions[1].id, result: 'incorrect' },
      ],
    });
    await waitForTransaction(tx);

    const histories = await repo.getHistoryForSet(set.id);
    expect(histories).toHaveLength(1);
    expect(histories[0].outcome).toBe('completed');
    expect(histories[0].answeredCount).toBe(2);
    expect(histories[0].totalCount).toBe(2);
    expect(formatAccuracy(histories[0].correctCount, histories[0].answeredCount)).toBe(
      '50%'
    );
    const meta = await repo.getAllHistoryMeta();
    expect(meta[set.id].latestHistory?.outcome).toBe('completed');
    await repo.close();
  });

  // 13. (R05-9) HomeScreen does not render resume controls or previous result summaries even when latestHistory exists
  it('13. renders HomeScreen without resume buttons, active-session cards, or latest result summary even with latestHistory', () => {
    const set = makeParsedSet('表示確認問題集', [['Q1', 'A1']]);
    const latestHistory = {
      id: 'hist-latest-1',
      setId: set.id,
      sessionId: 'sess-latest-1',
      rootSessionId: 'sess-latest-1',
      sourceSessionId: null,
      studyType: 'normal' as const,
      outcome: 'interrupted' as const,
      startedAt: '2026-12-21T12:00:00.000Z',
      completedAt: '2026-12-21T12:05:00.000Z',
      totalCount: 4,
      answeredCount: 3,
      correctCount: 1,
      incorrectCount: 1,
      skippedCount: 1,
      items: [{ questionId: set.questions[0].id, result: 'correct' as const }],
    };

    const html = renderToStaticMarkup(
      createElement(HomeScreen, {
        questionSets: [set],
        historyMetaBySetId: {
          [set.id]: {
            historyCount: 2,
            latestHistory,
          },
        },
        storageNotice: null,
        onDismissStorageNotice: () => {},
        onRetrySave: () => {},
        onReloadLatest: () => {},
        onImportSets: async () => ({ ok: true }),
        onDeleteSet: async () => {},
        onStartSet: () => {},
        onOpenHistory: () => {},
      })
    );

    expect(html).not.toContain('続きから再開');
    expect(html).not.toContain('途中の学習があります');
    expect(html).not.toContain('未保存の学習があります');
    expect(html).not.toContain('先ほど途中までやった結果');
    expect(html).not.toContain('完了した結果');
    expect(html).not.toContain('最新');
    expect(html).not.toContain('正解');
    expect(html).not.toContain('不正解');
    expect(html).not.toContain('スキップ');
    expect(html).not.toContain('途中終了');
    expect(html).not.toContain('完了');
    expect(html).toContain('表示確認問題集');
    expect(html).toContain('1問');
    expect(html).toContain('履歴 2件');
    expect(html).toContain('はじめる');
  });

  // 14. (R05-10) DB delete failure on 0-answer exit prevents clean exit and deduplicates concurrent calls
  it('14. keeps unsaved state on 0-answer exit when DB delete fails and prevents duplicate concurrent deletes', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('削除失敗テスト', [
      ['Q1', 'A1'],
      ['Q2', 'A2'],
    ]);
    await repo.importQuestionSets([set]);

    let callCount = 0;
    let releaseAttempt!: () => void;
    const waitAttempt = new Promise<void>((resolve) => {
      releaseAttempt = resolve;
    });
    const wrappedRepo: SessionRepositoryPort = {
      getActiveSessionSnapshot: () => repo.getActiveSessionSnapshot(),
      saveActiveSession: (data, rev) => repo.saveActiveSession(data, rev),
      clearActiveSession: async () => {
        callCount += 1;
        await waitAttempt;
        throw new StorageError('TX_FAILED', '途中状態の削除に失敗しました');
      },
      completeStudySession: (input) => repo.completeStudySession(input),
    };

    const coordinator = createSessionCoordinator(wrappedRepo);
    await coordinator.startSession(makeSession(set, 'sess-clear-fail'));

    const p1 = coordinator.clearActiveDbSession();
    const p2 = coordinator.clearActiveDbSession();
    expect(coordinator.getState().isClearing).toBe(true);
    releaseAttempt();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(callCount).toBe(1);
    expect(r1).toEqual({ ok: false, isConflict: false });
    expect(r2).toEqual({ ok: false, isConflict: false });

    const state = coordinator.getState();
    expect(state.isClearing).toBe(false);
    expect(state.hasPendingClear).toBe(true);
    expect(state.hasUnsavedChanges).toBe(true);
    expect(state.isConflict).toBe(false);
    expect(state.storageNotice?.message).toContain('途中状態の削除に失敗しました');

    // External dismiss must not silently hide pending clear notice
    coordinator.setExternalNotice(null);
    expect(coordinator.getState().storageNotice).not.toBeNull();

    // Active session must still exist in DB
    expect((await repo.getActiveSessionSnapshot()).session?.sessionId).toBe(
      'sess-clear-fail'
    );
    expect(await repo.getHistoryForSet(set.id)).toHaveLength(0);
    await repo.close();
  });

  // 15. (R05-10) Retry after DB delete failure deletes active session and clears unsaved state
  it('15. deletes active session and exits cleanly when retrying after 0-answer delete failure', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('削除再試行テスト', [
      ['Q1', 'A1'],
      ['Q2', 'A2'],
    ]);
    await repo.importQuestionSets([set]);

    let failOnce = true;
    let callCount = 0;
    const wrappedRepo: SessionRepositoryPort = {
      getActiveSessionSnapshot: () => repo.getActiveSessionSnapshot(),
      saveActiveSession: (data, rev) => repo.saveActiveSession(data, rev),
      clearActiveSession: (rev) => {
        callCount += 1;
        if (failOnce) {
          failOnce = false;
          return Promise.reject(
            new StorageError('TX_FAILED', '一時的な削除エラーが発生しました')
          );
        }
        return repo.clearActiveSession(rev);
      },
      completeStudySession: (input) => repo.completeStudySession(input),
    };

    const coordinator = createSessionCoordinator(wrappedRepo);
    await coordinator.startSession(makeSession(set, 'sess-clear-retry'));

    const first = await coordinator.clearActiveDbSession();
    expect(first).toEqual({ ok: false, isConflict: false });
    expect(coordinator.getState().hasPendingClear).toBe(true);
    expect((await repo.getActiveSessionSnapshot()).session?.sessionId).toBe(
      'sess-clear-retry'
    );

    await coordinator.retryPending();
    expect(callCount).toBe(2);
    const after = coordinator.getState();
    expect(after.hasPendingClear).toBe(false);
    expect(after.isClearing).toBe(false);
    expect(after.hasUnsavedChanges).toBe(false);
    expect(after.storageNotice).toBeNull();
    expect((await repo.getActiveSessionSnapshot()).session).toBeNull();
    expect(await repo.getHistoryForSet(set.id)).toHaveLength(0);
    await repo.close();
  });

  // 16. (R05-10) Conflict on 0-answer exit stops retry and preserves newer DB session
  it('16. stops retry and preserves newer tab session when conflict occurs on 0-answer exit', async () => {
    const repoTabA = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const repoTabB = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('削除競合テスト', [
      ['Q1', 'A1'],
      ['Q2', 'A2'],
    ]);
    await repoTabA.importQuestionSets([set]);

    let clearCalls = 0;
    const wrappedRepoA: SessionRepositoryPort = {
      getActiveSessionSnapshot: () => repoTabA.getActiveSessionSnapshot(),
      saveActiveSession: (data, rev) => repoTabA.saveActiveSession(data, rev),
      clearActiveSession: (rev) => {
        clearCalls += 1;
        return repoTabA.clearActiveSession(rev);
      },
      completeStudySession: (input) => repoTabA.completeStudySession(input),
    };

    const coordA = createSessionCoordinator(wrappedRepoA);
    await coordA.startSession(makeSession(set, 'sess-tab-a'));

    // Another tab overwrites the active session and advances guardRevision
    const snapB = await repoTabB.getActiveSessionSnapshot();
    await repoTabB.saveActiveSession(
      {
        setId: set.id,
        sessionId: 'sess-tab-b',
        rootSessionId: 'sess-tab-b',
        sourceSessionId: null,
        studyType: 'normal',
        questionIds: set.questions.map((q) => q.id),
        currentIndex: 1,
        records: [{ questionId: set.questions[0].id, result: 'correct' }],
        startedAt: '2026-12-21T14:10:00.000Z',
      },
      snapB.guardRevision
    );

    const res = await coordA.clearActiveDbSession();
    expect(res).toEqual({ ok: false, isConflict: true });
    expect(clearCalls).toBe(1);
    expect(coordA.getState().isConflict).toBe(true);
    expect(coordA.getState().storageNotice?.isConflict).toBe(true);

    // Retrying or re-invoking clear must NOT touch DB or overwrite Tab B's session
    await coordA.retryPending();
    const blocked = await coordA.clearActiveDbSession();
    expect(blocked).toEqual({ ok: false, isConflict: true });
    expect(clearCalls).toBe(1);
    expect((await repoTabB.getActiveSessionSnapshot()).session?.sessionId).toBe(
      'sess-tab-b'
    );

    // Reloading latest clears conflict and observes Tab B's session
    const reloaded = await coordA.reloadLatest();
    expect(reloaded.session?.sessionId).toBe('sess-tab-b');
    expect(coordA.getState().isConflict).toBe(false);
    expect(coordA.getState().hasPendingClear).toBe(false);
    expect(coordA.getState().storageNotice).toBeNull();

    await repoTabA.close();
    await repoTabB.close();
  });
});
