import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  exportQuestionSetJson,
  LEGACY_STORAGE_KEY,
  parseQuestionSetJson,
  shuffleQuestions,
} from '../domain/questionSet';
import {
  ConflictError,
  STORE_ACTIVE_SESSION,
  STORE_HISTORY,
  STORE_META,
  STORE_QUESTION_SETS,
  StorageError,
} from '../storage/database';
import { createStudyRepository } from '../storage/repository';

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

describe('IndexedDB repository & lifecycle', () => {
  let idb: IDBFactory;
  let dbName: string;

  beforeEach(() => {
    idb = new IDBFactory();
    dbName = `test_db_${Math.random().toString(36).slice(2, 10)}`;
  });

  // 1. localStorage -> IndexedDB migration & stripping legacy lastResult
  it('migrates legacy localStorage question sets without lastResult and removes key after commit', async () => {
    const legacyPayload = [
      {
        id: 'legacy-1',
        name: '旧英単語',
        importedAt: '2026-01-01T00:00:00.000Z',
        lastResult: {
          correct: 2,
          incorrect: 0,
          skipped: 0,
          total: 2,
          completedAt: '2026-01-02T00:00:00.000Z',
        },
        questions: [
          { id: 'lq-1', questionText: 'apple', answerText: 'りんご' },
          { id: 'lq-2', questionText: 'cat', answerText: 'ねこ' },
        ],
      },
    ];
    const storage = createMemoryStorage({
      [LEGACY_STORAGE_KEY]: JSON.stringify(legacyPayload),
    });

    const repo = createStudyRepository({
      dbName,
      indexedDb: idb,
      localStorage: storage,
    });

    const migration = await repo.migrateLegacyQuestionSets();
    expect(migration.migratedCount).toBe(1);
    expect(migration.alreadyMigrated).toBe(false);
    expect(storage.getItem(LEGACY_STORAGE_KEY)).toBeNull();

    const sets = await repo.getQuestionSets();
    expect(sets).toHaveLength(1);
    expect(sets[0].id).toBe('legacy-1');
    expect(sets[0].name).toBe('旧英単語');
    expect(sets[0].revision).toBe(1);
    expect('lastResult' in sets[0]).toBe(false);
    await repo.close();
  });

  // 2. Migration idempotency after mid-flight failure
  it('keeps localStorage intact on migration failure and avoids duplicates on retry', async () => {
    const legacyPayload = [
      {
        id: 'legacy-dup-1',
        name: '重複チェック問題集',
        importedAt: '2026-01-01T00:00:00.000Z',
        questions: [{ id: 'q1', questionText: 'Q1', answerText: 'A1' }],
      },
    ];
    const storage = createMemoryStorage({
      [LEGACY_STORAGE_KEY]: JSON.stringify(legacyPayload),
    });

    const repo = createStudyRepository({
      dbName,
      indexedDb: idb,
      localStorage: storage,
    });

    // Simulate partial prior write before migration marker was saved
    const preSet = {
      id: 'legacy-dup-1',
      name: '重複チェック問題集',
      importedAt: '2026-01-01T00:00:00.000Z',
      revision: 1,
      questions: [{ id: 'q1', questionText: 'Q1', answerText: 'A1' }],
    };
    await repo.importQuestionSets([preSet]);

    // First run with corrupted legacy JSON should fail and preserve localStorage
    const brokenStorage = createMemoryStorage({
      [LEGACY_STORAGE_KEY]: '{broken',
    });
    const brokenRepo = createStudyRepository({
      dbName,
      indexedDb: idb,
      localStorage: brokenStorage,
    });
    await expect(brokenRepo.migrateLegacyQuestionSets()).rejects.toBeInstanceOf(
      StorageError
    );
    expect(brokenStorage.getItem(LEGACY_STORAGE_KEY)).toBe('{broken');

    // Retry with valid legacy data should skip already-inserted ID without duplicating
    const retryResult = await repo.migrateLegacyQuestionSets();
    expect(retryResult.migratedCount).toBe(0);
    expect(storage.getItem(LEGACY_STORAGE_KEY)).toBeNull();

    const sets = await repo.getQuestionSets();
    expect(sets).toHaveLength(1);
    expect(sets[0].id).toBe('legacy-dup-1');
    await repo.close();
    await brokenRepo.close();
  });

  // 3. Multiple question sets registration (including identical name/content) and deletion
  it('registers multiple question sets even with identical name and content, and deletes by ID', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const setA1 = makeParsedSet('同じ名前', [['Q1', 'A1']]);
    const setA2 = makeParsedSet('同じ名前', [['Q1', 'A1']]);
    const setB = makeParsedSet('別の名前', [['Q2', 'A2']]);

    await repo.importQuestionSets([setA1, setA2, setB]);
    let sets = await repo.getQuestionSets();
    expect(sets).toHaveLength(3);

    await repo.deleteQuestionSet(setA1.id);
    sets = await repo.getQuestionSets();
    expect(sets).toHaveLength(2);
    expect(sets.map((s) => s.id)).not.toContain(setA1.id);
    expect(sets.map((s) => s.id)).toContain(setA2.id);
    await repo.close();
  });

  // 4. JSON export & re-import round-trip without internal metadata
  it('exports UTF-8 compatible JSON without internal IDs/history and re-imports cleanly', async () => {
    const original = makeParsedSet('社会一問一答', [
      ['日本の首都は？', '東京'],
      ['日本で一番高い山は？', '富士山'],
    ]);
    const exportedJson = exportQuestionSetJson(original);
    const parsedRaw = JSON.parse(exportedJson) as Record<string, unknown>;

    expect(Object.keys(parsedRaw).sort()).toEqual(['問題集', '問題集名称'].sort());
    const exportedItems = parsedRaw['問題集'] as Array<Record<string, unknown>>;
    expect(Object.keys(exportedItems[0]).sort()).toEqual(['回答', '問題文'].sort());

    const reimported = parseQuestionSetJson(exportedJson);
    expect(reimported.ok).toBe(true);
    if (reimported.ok) {
      expect(reimported.questionSet.id).not.toBe(original.id);
      expect(reimported.questionSet.name).toBe('社会一問一答');
      expect(reimported.questionSet.questions).toHaveLength(2);
      expect(reimported.questionSet.questions[1].answerText).toBe('富士山');
    }
  });

  // 5 & 6 & 7. Active session save/resume, shuffled order preservation, correct/incorrect/skip/undo
  it('saves and resumes active session with shuffled order and undo updates', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('シャッフルテスト', [
      ['Q1', 'A1'],
      ['Q2', 'A2'],
      ['Q3', 'A3'],
      ['Q4', 'A4'],
    ]);
    await repo.importQuestionSets([set]);

    const shuffledIds = shuffleQuestions(set.questions).map((q) => q.id);
    const saved1 = await repo.saveActiveSession(
      {
        setId: set.id,
        sessionId: 'sess-1',
        rootSessionId: 'sess-1',
        sourceSessionId: null,
        studyType: 'normal',
        questionIds: shuffledIds,
        currentIndex: 2,
        records: [
          { questionId: shuffledIds[0], result: 'correct' },
          { questionId: shuffledIds[1], result: 'incorrect' },
        ],
        startedAt: '2026-12-01T10:00:00.000Z',
      },
      0
    );
    expect(saved1.revision).toBe(1);

    // Undo second answer and skip it instead
    const saved2 = await repo.saveActiveSession(
      {
        setId: set.id,
        sessionId: 'sess-1',
        rootSessionId: 'sess-1',
        sourceSessionId: null,
        studyType: 'normal',
        questionIds: shuffledIds,
        currentIndex: 2,
        records: [
          { questionId: shuffledIds[0], result: 'correct' },
          { questionId: shuffledIds[1], result: 'skipped' },
        ],
        startedAt: '2026-12-01T10:00:00.000Z',
      },
      saved1.revision
    );

    const snapshot = await repo.getActiveSessionSnapshot();
    expect(snapshot.guardRevision).toBe(saved2.revision);
    expect(snapshot.session?.questionIds).toEqual(shuffledIds);
    expect(snapshot.session?.currentIndex).toBe(2);
    expect(snapshot.session?.records).toEqual([
      { questionId: shuffledIds[0], result: 'correct' },
      { questionId: shuffledIds[1], result: 'skipped' },
    ]);
    await repo.close();
  });

  // 8 & 9. Normal completion history & chained review lineage
  it('stores normal and nested review histories independently while tracking rootSessionId', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('履歴連携', [
      ['Q1', 'A1'],
      ['Q2', 'A2'],
      ['Q3', 'A3'],
    ]);
    await repo.importQuestionSets([set]);

    const normalActive = await repo.saveActiveSession(
      {
        setId: set.id,
        sessionId: 'root-sess',
        rootSessionId: 'root-sess',
        sourceSessionId: null,
        studyType: 'normal',
        questionIds: set.questions.map((q) => q.id),
        currentIndex: 0,
        records: [],
        startedAt: '2026-12-01T09:00:00.000Z',
      },
      0
    );

    const normalComplete = await repo.completeStudySession({
      setId: set.id,
      sessionId: 'root-sess',
      rootSessionId: 'root-sess',
      sourceSessionId: null,
      studyType: 'normal',
      startedAt: '2026-12-01T09:00:00.000Z',
      completedAt: '2026-12-01T09:05:00.000Z',
      items: [
        { questionId: set.questions[0].id, result: 'correct' },
        { questionId: set.questions[1].id, result: 'incorrect' },
        { questionId: set.questions[2].id, result: 'skipped' },
      ],
      expectedRevision: normalActive.revision,
    });
    expect(normalComplete.status).toBe('completed');
    // Active session must be deleted atomically upon completion
    const afterNormal = await repo.getActiveSessionSnapshot();
    expect(afterNormal.session).toBeNull();

    // First review referencing root-sess
    const rev1 = await repo.completeStudySession({
      setId: set.id,
      sessionId: 'review-1',
      rootSessionId: 'root-sess',
      sourceSessionId: 'root-sess',
      studyType: 'review',
      startedAt: '2026-12-01T10:00:00.000Z',
      completedAt: '2026-12-01T10:03:00.000Z',
      items: [
        { questionId: set.questions[1].id, result: 'correct' },
        { questionId: set.questions[2].id, result: 'incorrect' },
      ],
      expectedRevision: normalComplete.guardRevision,
    });

    // Second review launched from review-1 must still trace rootSessionId -> root-sess
    await repo.completeStudySession({
      setId: set.id,
      sessionId: 'review-2',
      rootSessionId: 'root-sess',
      sourceSessionId: 'review-1',
      studyType: 'review',
      startedAt: '2026-12-01T11:00:00.000Z',
      completedAt: '2026-12-01T11:01:00.000Z',
      items: [{ questionId: set.questions[2].id, result: 'correct' }],
      expectedRevision: rev1.guardRevision,
    });

    const history = await repo.getHistoryForSet(set.id);
    expect(history).toHaveLength(3);
    // Newest first
    expect(history.map((h) => h.sessionId)).toEqual([
      'review-2',
      'review-1',
      'root-sess',
    ]);
    expect(history[0].rootSessionId).toBe('root-sess');
    expect(history[0].sourceSessionId).toBe('review-1');
    // Confirm questionText/answerText are NOT duplicated inside history items
    expect(Object.keys(history[2].items[0]).sort()).toEqual(
      ['questionId', 'result'].sort()
    );
    await repo.close();
  });

  // 10. Individual history delete & delete all for a set
  it('deletes a single history record and all history for a set without removing the set', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('履歴削除テスト', [['Q1', 'A1']]);
    await repo.importQuestionSets([set]);

    const c1 = await repo.completeStudySession({
      setId: set.id,
      sessionId: 'h-1',
      rootSessionId: 'h-1',
      sourceSessionId: null,
      studyType: 'normal',
      startedAt: '2026-12-01T09:00:00.000Z',
      completedAt: '2026-12-01T09:01:00.000Z',
      items: [{ questionId: set.questions[0].id, result: 'correct' }],
      expectedRevision: 0,
    });
    const c2 = await repo.completeStudySession({
      setId: set.id,
      sessionId: 'h-2',
      rootSessionId: 'h-2',
      sourceSessionId: null,
      studyType: 'normal',
      startedAt: '2026-12-01T10:00:00.000Z',
      completedAt: '2026-12-01T10:01:00.000Z',
      items: [{ questionId: set.questions[0].id, result: 'incorrect' }],
      expectedRevision: c1.guardRevision,
    });

    await repo.deleteHistoryEntry(c1.history.id);
    let list = await repo.getHistoryForSet(set.id);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(c2.history.id);

    await repo.deleteAllHistoryForSet(set.id);
    list = await repo.getHistoryForSet(set.id);
    expect(list).toHaveLength(0);
    expect(await repo.getQuestionSetById(set.id)).not.toBeNull();
    await repo.close();
  });

  // 11. Cascade delete question set + related history + active session
  it('deletes question set, its history, and its active session in one transaction without touching other sets', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const setA = makeParsedSet('A', [['QA', 'AA']]);
    const setB = makeParsedSet('B', [['QB', 'AB']]);
    await repo.importQuestionSets([setA, setB]);

    const cA = await repo.completeStudySession({
      setId: setA.id,
      sessionId: 'sess-a-hist',
      rootSessionId: 'sess-a-hist',
      sourceSessionId: null,
      studyType: 'normal',
      startedAt: '2026-12-01T09:00:00.000Z',
      items: [{ questionId: setA.questions[0].id, result: 'correct' }],
      expectedRevision: 0,
    });
    await repo.completeStudySession({
      setId: setB.id,
      sessionId: 'sess-b-hist',
      rootSessionId: 'sess-b-hist',
      sourceSessionId: null,
      studyType: 'normal',
      startedAt: '2026-12-01T09:10:00.000Z',
      items: [{ questionId: setB.questions[0].id, result: 'incorrect' }],
      expectedRevision: cA.guardRevision,
    });

    const snapBefore = await repo.getActiveSessionSnapshot();
    await repo.saveActiveSession(
      {
        setId: setA.id,
        sessionId: 'sess-a-active',
        rootSessionId: 'sess-a-active',
        sourceSessionId: null,
        studyType: 'normal',
        questionIds: [setA.questions[0].id],
        currentIndex: 0,
        records: [],
        startedAt: '2026-12-01T09:20:00.000Z',
      },
      snapBefore.guardRevision
    );

    const deleteRes = await repo.deleteQuestionSet(setA.id);
    expect(deleteRes.deletedActiveSession).toBe(true);
    expect(await repo.getQuestionSetById(setA.id)).toBeNull();
    expect(await repo.getHistoryForSet(setA.id)).toHaveLength(0);
    expect((await repo.getActiveSessionSnapshot()).session).toBeNull();

    // Set B and its history must remain untouched
    expect(await repo.getQuestionSetById(setB.id)).not.toBeNull();
    expect(await repo.getHistoryForSet(setB.id)).toHaveLength(1);
    await repo.close();
  });

  // 12 & 13. Save failure retry & multi-tab conflict detection
  it('rejects stale revision writes (multi-tab conflict) and allows retrying latest state after transient failure', async () => {
    const repoTabA = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const repoTabB = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });

    const set = makeParsedSet('競合テスト', [
      ['Q1', 'A1'],
      ['Q2', 'A2'],
    ]);
    await repoTabA.importQuestionSets([set]);

    // Both tabs start seeing guardRevision 0
    const saveA1 = await repoTabA.saveActiveSession(
      {
        setId: set.id,
        sessionId: 'sess-shared',
        rootSessionId: 'sess-shared',
        sourceSessionId: null,
        studyType: 'normal',
        questionIds: set.questions.map((q) => q.id),
        currentIndex: 1,
        records: [{ questionId: set.questions[0].id, result: 'correct' }],
        startedAt: '2026-12-01T09:00:00.000Z',
      },
      0
    );
    expect(saveA1.revision).toBe(1);

    // Tab B tries writing with stale revision 0 -> ConflictError
    await expect(
      repoTabB.saveActiveSession(
        {
          setId: set.id,
          sessionId: 'sess-other',
          rootSessionId: 'sess-other',
          sourceSessionId: null,
          studyType: 'normal',
          questionIds: set.questions.map((q) => q.id),
          currentIndex: 0,
          records: [],
          startedAt: '2026-12-01T09:00:05.000Z',
        },
        0
      )
    ).rejects.toBeInstanceOf(ConflictError);

    // Even after Tab A clears activeSession (rev 2), Tab B trying with rev 1 must be rejected!
    const clearedRev = await repoTabA.clearActiveSession(saveA1.revision);
    expect(clearedRev).toBe(2);
    await expect(
      repoTabB.saveActiveSession(
        {
          setId: set.id,
          sessionId: 'sess-stale-ghost',
          rootSessionId: 'sess-stale-ghost',
          sourceSessionId: null,
          studyType: 'normal',
          questionIds: set.questions.map((q) => q.id),
          currentIndex: 1,
          records: [],
          startedAt: '2026-12-01T09:01:00.000Z',
        },
        saveA1.revision
      )
    ).rejects.toBeInstanceOf(ConflictError);

    // Retrying with latest revision succeeds cleanly
    const retried = await repoTabB.saveActiveSession(
      {
        setId: set.id,
        sessionId: 'sess-latest',
        rootSessionId: 'sess-latest',
        sourceSessionId: null,
        studyType: 'normal',
        questionIds: set.questions.map((q) => q.id),
        currentIndex: 1,
        records: [{ questionId: set.questions[0].id, result: 'skipped' }],
        startedAt: '2026-12-01T09:02:00.000Z',
      },
      clearedRev
    );
    expect(retried.revision).toBe(3);

    await repoTabA.close();
    await repoTabB.close();
  });

  // 14. Double-completion prevention
  it('prevents duplicate history records when completeStudySession is called twice with the same sessionId', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('二重完了テスト', [['Q1', 'A1']]);
    await repo.importQuestionSets([set]);

    const first = await repo.completeStudySession({
      setId: set.id,
      sessionId: 'dup-sess',
      rootSessionId: 'dup-sess',
      sourceSessionId: null,
      studyType: 'normal',
      startedAt: '2026-12-01T09:00:00.000Z',
      items: [{ questionId: set.questions[0].id, result: 'correct' }],
      expectedRevision: 0,
    });
    expect(first.status).toBe('completed');

    const second = await repo.completeStudySession({
      setId: set.id,
      sessionId: 'dup-sess',
      rootSessionId: 'dup-sess',
      sourceSessionId: null,
      studyType: 'normal',
      startedAt: '2026-12-01T09:00:00.000Z',
      items: [{ questionId: set.questions[0].id, result: 'correct' }],
      expectedRevision: first.guardRevision,
    });
    expect(second.status).toBe('already_completed');
    expect(second.history.id).toBe(first.history.id);

    const history = await repo.getHistoryForSet(set.id);
    expect(history).toHaveLength(1);
    await repo.close();
  });

  // 15. IndexedDB transaction rollback when aborted midway
  it('rolls back all store writes when a multi-store transaction aborts', async () => {
    const repo = createStudyRepository({ dbName, indexedDb: idb, localStorage: null });
    const set = makeParsedSet('ロールバックテスト', [['Q1', 'A1']]);
    await repo.importQuestionSets([set]);

    const db = await repo.getDb();
    const tx = db.transaction(
      [STORE_QUESTION_SETS, STORE_HISTORY, STORE_ACTIVE_SESSION, STORE_META],
      'readwrite'
    );

    tx.objectStore(STORE_ACTIVE_SESSION).put({
      key: 'current',
      setId: set.id,
      sessionId: 'rb-sess',
      rootSessionId: 'rb-sess',
      sourceSessionId: null,
      studyType: 'normal',
      questionIds: [set.questions[0].id],
      currentIndex: 0,
      records: [],
      startedAt: '2026-12-01T09:00:00.000Z',
      updatedAt: '2026-12-01T09:00:00.000Z',
      revision: 99,
    });
    tx.objectStore(STORE_HISTORY).add({
      id: 'rb-hist',
      setId: set.id,
      sessionId: 'rb-sess',
      rootSessionId: 'rb-sess',
      sourceSessionId: null,
      studyType: 'normal',
      startedAt: '2026-12-01T09:00:00.000Z',
      completedAt: '2026-12-01T09:01:00.000Z',
      totalCount: 1,
      correctCount: 1,
      incorrectCount: 0,
      skippedCount: 0,
      items: [{ questionId: set.questions[0].id, result: 'correct' }],
    });

    await new Promise<void>((resolve) => {
      tx.onabort = () => resolve();
      tx.abort();
    });

    expect((await repo.getActiveSessionSnapshot()).session).toBeNull();
    expect(await repo.getHistoryForSet(set.id)).toHaveLength(0);
    await repo.close();
  });
});
