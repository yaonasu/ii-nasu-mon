import type { ActiveSessionRecord, StudySession } from '../domain/types';
import { ConflictError, StorageError } from './database';
import type {
  ActiveSessionSnapshot,
  CompleteSessionInput,
  CompleteSessionResult,
} from './repository';

export type CompletionStatus = 'idle' | 'saving' | 'saved' | 'unsaved' | 'conflict';

export interface StorageNoticeState {
  message: string;
  isConflict: boolean;
  hasUnsavedChanges: boolean;
}

export interface SessionCoordinatorState {
  activeDbSession: ActiveSessionRecord | null;
  guardRevision: number;
  unsavedSession: StudySession | null;
  hasUnsavedNewSession: boolean;
  completionStatus: CompletionStatus;
  hasPendingCompletion: boolean;
  completingSessionId: string | null;
  isClearing: boolean;
  hasPendingClear: boolean;
  isConflict: boolean;
  hasUnsavedChanges: boolean;
  storageNotice: StorageNoticeState | null;
}

export interface SessionRepositoryPort {
  getActiveSessionSnapshot: () => Promise<ActiveSessionSnapshot>;
  saveActiveSession: (
    sessionData: Omit<ActiveSessionRecord, 'key' | 'revision' | 'updatedAt'>,
    expectedRevision: number
  ) => Promise<ActiveSessionRecord>;
  clearActiveSession: (expectedRevision: number) => Promise<number>;
  completeStudySession: (
    input: CompleteSessionInput
  ) => Promise<CompleteSessionResult>;
}

export interface SessionCoordinatorCallbacks {
  onStateChange?: (state: SessionCoordinatorState) => void;
  onSessionSaved?: (saved: ActiveSessionRecord) => void;
  onSessionCleared?: (guardRevision: number) => void;
  onHistoryCommitted?: (
    result: CompleteSessionResult,
    setId: string
  ) => void | Promise<void>;
}

export interface DeleteQuestionSetResult {
  deletedActiveSession: boolean;
  guardRevision: number;
}

export function buildActiveSessionPayload(
  session: StudySession
): Omit<ActiveSessionRecord, 'key' | 'revision' | 'updatedAt'> {
  return {
    setId: session.setId,
    sessionId: session.sessionId,
    rootSessionId: session.rootSessionId,
    sourceSessionId: session.sourceSessionId,
    studyType: session.studyType,
    questionIds: session.queue.map((q) => q.id),
    currentIndex: session.currentIndex,
    records: session.records.map((r) => ({
      questionId: r.question.id,
      result: r.result,
    })),
    startedAt: session.startedAt,
  };
}

export function createSessionCoordinator(
  repo: SessionRepositoryPort,
  callbacks: SessionCoordinatorCallbacks = {}
) {
  let activeDbSession: ActiveSessionRecord | null = null;
  let guardRevision = 0;
  let pendingSave: StudySession | null = null;
  let pendingCompletion: Omit<CompleteSessionInput, 'expectedRevision'> | null =
    null;
  let completingSessionId: string | null = null;
  let completionStatus: CompletionStatus = 'idle';
  let storageNotice: StorageNoticeState | null = null;

  // Single FIFO queue serializing all DB-mutating & snapshot-sync operations
  let saveQueue: Promise<void> = Promise.resolve();
  // Incremented whenever logical session context changes (start/complete/discard/clear/delete/reload)
  let activeSessionScope = 0;
  // Tracks the scope of any active discard that should clean up an in-flight save if it commits
  let cleanupCommittedScope: number | null = null;
  let cleanupCommittedSessionId: string | null = null;
  // Prevents stale queued or in-flight saves from resurrecting deleted question sets
  const deletedSetIds = new Set<string>();
  // Tracks active DB mutations in flight so background snapshot refreshes don't clobber revision
  let inFlightOps = 0;
  // Tracks 0-answer exit clear state to prevent duplicate execution and enable retry on failure
  let isClearing = false;
  let pendingClear = false;
  let inFlightClearPromise: Promise<{ ok: boolean; isConflict?: boolean }> | null = null;

  function computeState(): SessionCoordinatorState {
    const hasUnsavedChanges = Boolean(
      pendingSave || pendingCompletion || pendingClear || storageNotice?.hasUnsavedChanges
    );
    const hasUnsavedNewSession = Boolean(
      pendingSave && pendingSave.sessionId !== activeDbSession?.sessionId
    );
    const isConflict = Boolean(
      storageNotice?.isConflict || completionStatus === 'conflict'
    );

    return {
      activeDbSession,
      guardRevision,
      unsavedSession: pendingSave,
      hasUnsavedNewSession,
      completionStatus,
      hasPendingCompletion: pendingCompletion !== null,
      completingSessionId,
      isClearing,
      hasPendingClear: pendingClear,
      isConflict,
      hasUnsavedChanges,
      storageNotice,
    };
  }

  function emit() {
    callbacks.onStateChange?.(computeState());
  }

  function enqueue(task: () => Promise<void>): Promise<void> {
    inFlightOps += 1;
    const run = saveQueue
      .then(task, task)
      .finally(() => {
        inFlightOps = Math.max(0, inFlightOps - 1);
      });
    saveQueue = run.catch(() => {});
    return run;
  }

  function isSessionConflictActive() {
    return Boolean(storageNotice?.isConflict || completionStatus === 'conflict');
  }

  function advanceGuardRevision(nextRev: number) {
    if (nextRev > guardRevision) {
      guardRevision = nextRev;
    }
  }

  function runSavePending(expectedScope: number): Promise<void> {
    if (isSessionConflictActive()) {
      return Promise.resolve();
    }

    return enqueue(async () => {
      // Skip stale queued saves if session was discarded, switched, cleared, reloaded, or completed
      if (expectedScope !== activeSessionScope) return;
      if (isSessionConflictActive()) return;
      if (pendingCompletion) return;
      const target = pendingSave;
      if (!target) return;
      if (deletedSetIds.has(target.setId)) {
        pendingSave = null;
        emit();
        return;
      }

      const taskScope = expectedScope;
      const targetSetId = target.setId;
      const targetSessionId = target.sessionId;

      try {
        const saved = await repo.saveActiveSession(
          buildActiveSessionPayload(target),
          guardRevision
        );
        // Always track committed DB revision so subsequent operations stay consistent with IDB
        advanceGuardRevision(saved.revision);

        // Deleted question set must never resurrect into coordinator state
        if (deletedSetIds.has(targetSetId)) {
          return;
        }

        // If discarded while in-flight, never reflect the discarded session into state
        if (taskScope !== activeSessionScope) {
          if (
            cleanupCommittedScope === taskScope &&
            cleanupCommittedSessionId === targetSessionId
          ) {
            cleanupCommittedScope = null;
            cleanupCommittedSessionId = null;
            try {
              const clearedRev = await repo.clearActiveSession(guardRevision);
              advanceGuardRevision(clearedRev);
              if (activeDbSession?.sessionId === targetSessionId) {
                activeDbSession = null;
              }
              emit();
              callbacks.onSessionCleared?.(clearedRev);
            } catch {
              // Next reload/clear will observe actual DB revision
            }
          } else if (
            pendingSave &&
            pendingSave.sessionId !== targetSessionId &&
            !cleanupCommittedScope
          ) {
            // Session was switched (not discarded) while this save committed:
            // keep DB truth accurate in case the subsequent new session save fails
            activeDbSession = saved;
            emit();
          }
          return;
        }

        activeDbSession = saved;
        // Only clear pending if no newer progress snapshot arrived while awaiting commit
        if (pendingSave === target) {
          pendingSave = null;
          storageNotice = null;
        }
        emit();
        callbacks.onSessionSaved?.(saved);
      } catch (err) {
        // Ignore errors from deleted sets or superseded/discarded saves
        if (deletedSetIds.has(targetSetId)) {
          return;
        }
        if (taskScope !== activeSessionScope) {
          if (cleanupCommittedScope === taskScope) {
            cleanupCommittedScope = null;
            cleanupCommittedSessionId = null;
          }
          return;
        }

        if (err instanceof ConflictError) {
          storageNotice = {
            message: err.message,
            isConflict: true,
            hasUnsavedChanges: true,
          };
        } else {
          const msg =
            err instanceof StorageError
              ? err.message
              : '学習途中の保存に失敗しました。このまま学習を続けられます。';
          storageNotice = {
            message: msg,
            isConflict: false,
            hasUnsavedChanges: true,
          };
        }
        emit();
      }
    });
  }

  function runCompletePending(expectedScope: number): Promise<void> {
    if (isSessionConflictActive()) {
      return Promise.resolve();
    }

    return enqueue(async () => {
      if (expectedScope !== activeSessionScope) return;
      if (isSessionConflictActive()) return;
      const target = pendingCompletion;
      if (!target) return;
      if (deletedSetIds.has(target.setId)) {
        pendingCompletion = null;
        completingSessionId = null;
        completionStatus = 'idle';
        emit();
        return;
      }

      const taskScope = expectedScope;
      const targetSetId = target.setId;

      if (completionStatus !== 'saving') {
        completionStatus = 'saving';
        emit();
      }

      try {
        const result = await repo.completeStudySession({
          ...target,
          expectedRevision: guardRevision,
        });
        advanceGuardRevision(result.guardRevision);

        if (deletedSetIds.has(targetSetId) || taskScope !== activeSessionScope) {
          return;
        }

        activeDbSession = null;
        pendingSave = null;
        pendingCompletion = null;
        completionStatus = 'saved';
        storageNotice = null;
        emit();
        await callbacks.onHistoryCommitted?.(result, targetSetId);
      } catch (err) {
        if (deletedSetIds.has(targetSetId) || taskScope !== activeSessionScope) {
          return;
        }

        if (err instanceof ConflictError) {
          completionStatus = 'conflict';
          storageNotice = {
            message: err.message,
            isConflict: true,
            hasUnsavedChanges: true,
          };
        } else {
          completionStatus = 'unsaved';
          const msg =
            err instanceof StorageError
              ? err.message
              : '学習履歴の保存に失敗しました。「保存を再試行」からやり直してください。';
          storageNotice = {
            message: msg,
            isConflict: false,
            hasUnsavedChanges: true,
          };
        }
        emit();
      }
    });
  }

  function applyDbSnapshot(snapshot: ActiveSessionSnapshot, force = false) {
    const state = computeState();
    if (
      !force &&
      (state.hasUnsavedChanges || state.isConflict || inFlightOps > 0)
    ) {
      return state;
    }
    if (snapshot.session && deletedSetIds.has(snapshot.session.setId)) {
      activeDbSession = null;
    } else {
      activeDbSession = snapshot.session;
    }
    guardRevision = snapshot.guardRevision;
    emit();
    return computeState();
  }

  async function hydrateFromDb(): Promise<ActiveSessionSnapshot> {
    const snapshot = await repo.getActiveSessionSnapshot();
    applyDbSnapshot(snapshot, false);
    return snapshot;
  }

  function reloadLatest(): Promise<ActiveSessionSnapshot> {
    activeSessionScope += 1;
    cleanupCommittedScope = null;
    cleanupCommittedSessionId = null;
    pendingSave = null;
    pendingCompletion = null;
    completingSessionId = null;
    completionStatus = 'idle';
    pendingClear = false;
    storageNotice = null;
    emit();

    let resultSnapshot: ActiveSessionSnapshot = {
      session: null,
      guardRevision,
    };

    return enqueue(async () => {
      const snapshot = await repo.getActiveSessionSnapshot();
      resultSnapshot = snapshot;
      activeDbSession =
        snapshot.session && !deletedSetIds.has(snapshot.session.setId)
          ? snapshot.session
          : null;
      guardRevision = snapshot.guardRevision;
      emit();
    }).then(() => resultSnapshot);
  }

  function startSession(nextSession: StudySession): Promise<void> {
    activeSessionScope += 1;
    cleanupCommittedScope = null;
    cleanupCommittedSessionId = null;
    pendingCompletion = null;
    completingSessionId = null;
    completionStatus = 'idle';
    pendingClear = false;
    pendingSave = nextSession;
    // Clear prior transient notice when user intentionally starts a new session
    if (!storageNotice?.isConflict) {
      storageNotice = null;
    }
    emit();
    return runSavePending(activeSessionScope);
  }

  function recordProgress(updatedSession: StudySession): Promise<void> {
    pendingClear = false;
    pendingSave = updatedSession;
    emit();
    return runSavePending(activeSessionScope);
  }

  function completeSession(
    input: Omit<CompleteSessionInput, 'expectedRevision'>
  ): Promise<void> {
    // Prevent duplicate completion calls for the same sessionId
    if (
      completingSessionId === input.sessionId &&
      (completionStatus === 'saving' ||
        completionStatus === 'saved' ||
        completionStatus === 'unsaved' ||
        completionStatus === 'conflict')
    ) {
      return Promise.resolve();
    }

    activeSessionScope += 1;
    cleanupCommittedScope = null;
    cleanupCommittedSessionId = null;
    pendingClear = false;
    completingSessionId = input.sessionId;
    pendingSave = null;
    pendingCompletion = input;
    if (storageNotice?.isConflict) {
      completionStatus = 'conflict';
      emit();
      return Promise.resolve();
    }

    completionStatus = 'saving';
    storageNotice = null;
    emit();
    return runCompletePending(activeSessionScope);
  }

  function retryPending(): Promise<void> {
    if (isSessionConflictActive()) {
      return Promise.resolve();
    }
    if (pendingCompletion) {
      completionStatus = 'saving';
      emit();
      return runCompletePending(activeSessionScope);
    }
    if (pendingClear) {
      return clearActiveDbSession().then(() => {});
    }
    if (pendingSave) {
      return runSavePending(activeSessionScope);
    }
    return Promise.resolve();
  }

  function discardUnsavedState(options?: { cleanupIfCommitted?: boolean }) {
    const prevScope = activeSessionScope;
    const prevSessionId = pendingSave?.sessionId ?? null;
    activeSessionScope += 1;

    if (options?.cleanupIfCommitted && prevSessionId && inFlightOps > 0) {
      cleanupCommittedScope = prevScope;
      cleanupCommittedSessionId = prevSessionId;
    } else {
      cleanupCommittedScope = null;
      cleanupCommittedSessionId = null;
    }

    pendingSave = null;
    pendingCompletion = null;
    completingSessionId = null;
    completionStatus = 'idle';
    pendingClear = false;
    storageNotice = null;
    emit();
  }

  function resetCompletionViewState() {
    if (completionStatus === 'saved') {
      completionStatus = 'idle';
      completingSessionId = null;
      emit();
    }
  }

  function clearActiveDbSession(options?: {
    preserveUnsavedNewSession?: boolean;
  }): Promise<{ ok: boolean; isConflict?: boolean }> {
    // Prevent duplicate concurrent clear executions
    if (inFlightClearPromise) {
      return inFlightClearPromise;
    }
    if (isSessionConflictActive()) {
      return Promise.resolve({ ok: false, isConflict: true });
    }

    const keepUnsavedNew =
      Boolean(options?.preserveUnsavedNewSession) &&
      Boolean(pendingSave && pendingSave.sessionId !== activeDbSession?.sessionId);

    if (!keepUnsavedNew) {
      activeSessionScope += 1;
      cleanupCommittedScope = null;
      cleanupCommittedSessionId = null;
      pendingSave = null;
      pendingCompletion = null;
      completingSessionId = null;
      completionStatus = 'idle';
      storageNotice = null;
    }
    isClearing = true;
    emit();

    let outcome: { ok: boolean; isConflict?: boolean } = { ok: false };

    const promise = enqueue(async () => {
      try {
        const nextRev = await repo.clearActiveSession(guardRevision);
        advanceGuardRevision(nextRev);
        activeDbSession = null;
        pendingClear = false;
        isClearing = false;
        inFlightClearPromise = null;
        if (!keepUnsavedNew) {
          storageNotice = null;
        }
        emit();
        callbacks.onSessionCleared?.(nextRev);
        outcome = { ok: true };
      } catch (err) {
        isClearing = false;
        inFlightClearPromise = null;
        if (err instanceof ConflictError) {
          pendingClear = true;
          storageNotice = {
            message: err.message,
            isConflict: true,
            hasUnsavedChanges: true,
          };
          outcome = { ok: false, isConflict: true };
        } else {
          pendingClear = true;
          const msg =
            err instanceof StorageError
              ? err.message
              : '途中状態の削除に失敗しました。「保存を再試行」からやり直してください。';
          storageNotice = {
            message: msg,
            isConflict: false,
            hasUnsavedChanges: true,
          };
          outcome = { ok: false, isConflict: false };
        }
        emit();
      }
    }).then(() => outcome);

    inFlightClearPromise = promise;
    return promise;
  }

  function applyQuestionSetDeleted(
    setId: string,
    deletedActiveSession: boolean,
    newGuardRevision: number
  ) {
    deletedSetIds.add(setId);
    let invalidated = false;

    if (pendingSave?.setId === setId) {
      pendingSave = null;
      invalidated = true;
    }
    if (pendingCompletion?.setId === setId) {
      pendingCompletion = null;
      completingSessionId = null;
      completionStatus = 'idle';
      invalidated = true;
    }
    if (activeDbSession?.setId === setId || deletedActiveSession) {
      advanceGuardRevision(newGuardRevision);
      activeDbSession = null;
      pendingClear = false;
      invalidated = true;
    }
    if (invalidated) {
      activeSessionScope += 1;
      cleanupCommittedScope = null;
      cleanupCommittedSessionId = null;
      if (!pendingSave && !pendingCompletion && !pendingClear && !storageNotice?.isConflict) {
        storageNotice = null;
      }
    }
    emit();
  }

  function deleteQuestionSet(
    setId: string,
    executeDelete: () => Promise<DeleteQuestionSetResult>
  ): Promise<DeleteQuestionSetResult> {
    deletedSetIds.add(setId);

    const affectedCurrent =
      pendingSave?.setId === setId ||
      pendingCompletion?.setId === setId ||
      activeDbSession?.setId === setId;

    if (pendingSave?.setId === setId) {
      pendingSave = null;
    }
    if (pendingCompletion?.setId === setId) {
      pendingCompletion = null;
      completingSessionId = null;
      completionStatus = 'idle';
    }
    if (activeDbSession?.setId === setId) {
      pendingClear = false;
    }
    if (affectedCurrent) {
      activeSessionScope += 1;
      cleanupCommittedScope = null;
      cleanupCommittedSessionId = null;
      if (!pendingSave && !pendingCompletion && !pendingClear && !storageNotice?.isConflict) {
        storageNotice = null;
      }
      emit();
    }

    let deleteResult: DeleteQuestionSetResult | null = null;
    let deleteError: unknown = null;

    return enqueue(async () => {
      try {
        const result = await executeDelete();
        deleteResult = result;
        if (result.deletedActiveSession || activeDbSession?.setId === setId) {
          advanceGuardRevision(result.guardRevision);
          activeDbSession = null;
          pendingClear = false;
        }
        emit();
      } catch (err) {
        // Revert optimistic deletion guard only if the DB delete transaction itself failed
        deletedSetIds.delete(setId);
        deleteError = err;
        throw err;
      }
    })
      .then(() => {
        if (deleteError) throw deleteError;
        return deleteResult!;
      });
  }

  function setExternalNotice(next: StorageNoticeState | null) {
    if (
      next === null &&
      (pendingSave || pendingCompletion || pendingClear || storageNotice?.isConflict)
    ) {
      return;
    }
    storageNotice = next;
    emit();
  }

  function waitForQueue(): Promise<void> {
    return saveQueue;
  }

  return {
    getState: computeState,
    applyDbSnapshot,
    hydrateFromDb,
    reloadLatest,
    startSession,
    recordProgress,
    completeSession,
    retryPending,
    discardUnsavedState,
    resetCompletionViewState,
    clearActiveDbSession,
    applyQuestionSetDeleted,
    deleteQuestionSet,
    setExternalNotice,
    waitForQueue,
  };
}
