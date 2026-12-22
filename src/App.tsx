import { useCallback, useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from './components/ConfirmDialog';
import { HistoryDetailScreen } from './components/HistoryDetailScreen';
import { HistoryScreen } from './components/HistoryScreen';
import { HomeScreen } from './components/HomeScreen';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ResultScreen } from './components/ResultScreen';
import { StudyScreen } from './components/StudyScreen';
import { generateId, shuffleQuestions } from './domain/questionSet';
import type {
  AnswerResult,
  QuestionSet,
  QuestionSetMeta,
  QuizQuestion,
  StudyHistory,
  StudyOutcome,
  StudySession,
  StudyType,
} from './domain/types';
import { createSyncChannel, StorageError } from './storage/database';
import { studyRepository } from './storage/repository';
import {
  createSessionCoordinator,
  type SessionCoordinatorState,
  type StorageNoticeState,
} from './storage/sessionCoordinator';

type AppView = 'home' | 'study' | 'result' | 'history' | 'history_detail';

interface PendingStartAction {
  set: QuestionSet;
  studyType: StudyType;
  queue: QuizQuestion[];
  sourceSessionId: string | null;
  rootSessionId: string | null;
}

interface PendingDiscardDialog {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
}

function toHistoryItems(session: StudySession) {
  return session.records.map((r) => ({
    questionId: r.question.id,
    result: r.result,
  }));
}

export default function App() {
  const [initialized, setInitialized] = useState(false);
  const [questionSets, setQuestionSets] = useState<QuestionSet[]>([]);
  const [historyMetaBySetId, setHistoryMetaBySetId] = useState<
    Record<string, QuestionSetMeta>
  >({});
  const [coordState, setCoordState] = useState<SessionCoordinatorState>({
    activeDbSession: null,
    guardRevision: 0,
    unsavedSession: null,
    hasUnsavedNewSession: false,
    completionStatus: 'idle',
    hasPendingCompletion: false,
    completingSessionId: null,
    isClearing: false,
    hasPendingClear: false,
    isConflict: false,
    hasUnsavedChanges: false,
    storageNotice: null,
  });

  const [view, setView] = useState<AppView>('home');
  const [session, setSession] = useState<StudySession | null>(null);
  const [resultOutcome, setResultOutcome] = useState<StudyOutcome>('completed');

  const [historySetId, setHistorySetId] = useState<string | null>(null);
  const [historyList, setHistoryList] = useState<StudyHistory[]>([]);
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);

  const [pendingDiscard, setPendingDiscard] = useState<PendingDiscardDialog | null>(
    null
  );
  const [confirmReloadUnsaved, setConfirmReloadUnsaved] = useState(false);

  const syncChannelRef = useRef<ReturnType<typeof createSyncChannel> | null>(null);
  const coordinatorRef = useRef<ReturnType<typeof createSessionCoordinator> | null>(
    null
  );

  if (!coordinatorRef.current) {
    coordinatorRef.current = createSessionCoordinator(studyRepository, {
      onStateChange: (nextState) => {
        setCoordState(nextState);
      },
      onSessionSaved: (saved) => {
        syncChannelRef.current?.notify({
          type: 'active_session_changed',
          setId: saved.setId,
          revision: saved.revision,
        });
      },
      onSessionCleared: (revision) => {
        syncChannelRef.current?.notify({
          type: 'active_session_changed',
          revision,
        });
      },
      onHistoryCommitted: async (result, setId) => {
        const metaMap = await studyRepository.getAllHistoryMeta();
        setHistoryMetaBySetId(metaMap);
        syncChannelRef.current?.notify({
          type: 'history_changed',
          setId,
          revision: result.guardRevision,
        });
        syncChannelRef.current?.notify({
          type: 'active_session_changed',
          setId,
          revision: result.guardRevision,
        });
      },
    });
  }

  const getCoordinator = useCallback(() => {
    return coordinatorRef.current!;
  }, []);

  const setNotice = useCallback(
    (next: StorageNoticeState | null) => {
      getCoordinator().setExternalNotice(next);
    },
    [getCoordinator]
  );

  const refreshMetadata = useCallback(
    async (forceSnapshot = false) => {
      const [sets, metaMap, snapshot] = await Promise.all([
        studyRepository.getQuestionSets(),
        studyRepository.getAllHistoryMeta(),
        studyRepository.getActiveSessionSnapshot(),
      ]);
      setQuestionSets(sets);
      setHistoryMetaBySetId(metaMap);
      getCoordinator().applyDbSnapshot(snapshot, forceSnapshot);
      return { sets, metaMap, snapshot };
    },
    [getCoordinator]
  );

  const refreshHistoryForSet = useCallback(async (setId: string) => {
    const list = await studyRepository.getHistoryForSet(setId);
    setHistoryList(list);
    return list;
  }, []);

  const performReloadLatest = useCallback(async () => {
    try {
      await getCoordinator().reloadLatest();
      const [sets, metaMap] = await Promise.all([
        studyRepository.getQuestionSets(),
        studyRepository.getAllHistoryMeta(),
      ]);
      setQuestionSets(sets);
      setHistoryMetaBySetId(metaMap);

      if (view === 'study' || view === 'result') {
        setSession(null);
        setView('home');
      } else if ((view === 'history' || view === 'history_detail') && historySetId) {
        const exists = sets.some((s) => s.id === historySetId);
        if (!exists) {
          setHistorySetId(null);
          setSelectedHistoryId(null);
          setHistoryList([]);
          setView('home');
        } else {
          await refreshHistoryForSet(historySetId);
        }
      }
    } catch (err) {
      const current = getCoordinator().getState();
      const msg =
        err instanceof StorageError
          ? err.message
          : '最新状態の読み込みに失敗しました。';
      setNotice({
        message: msg,
        isConflict: current.isConflict,
        hasUnsavedChanges: current.hasUnsavedChanges,
      });
    }
  }, [view, historySetId, getCoordinator, refreshHistoryForSet, setNotice]);

  const handleRequestReloadLatest = useCallback(() => {
    if (getCoordinator().getState().hasUnsavedChanges) {
      setConfirmReloadUnsaved(true);
      return;
    }
    void performReloadLatest();
  }, [getCoordinator, performReloadLatest]);

  useEffect(() => {
    let mounted = true;

    const channel = createSyncChannel((msg) => {
      if (!mounted) return;
      const state = getCoordinator().getState();
      if (msg.type === 'question_sets_changed' || msg.type === 'history_changed') {
        if (state.hasUnsavedChanges) return;
        Promise.all([
          studyRepository.getQuestionSets(),
          studyRepository.getAllHistoryMeta(),
        ])
          .then(([sets, meta]) => {
            if (!mounted) return;
            setQuestionSets(sets);
            setHistoryMetaBySetId(meta);
            if (historySetId && msg.type === 'history_changed') {
              studyRepository
                .getHistoryForSet(historySetId)
                .then((list) => mounted && setHistoryList(list))
                .catch(() => {});
            }
          })
          .catch(() => {});
      }

      if (msg.type === 'active_session_changed') {
        if (view === 'study' || view === 'result' || state.hasUnsavedChanges) {
          return;
        }
        getCoordinator()
          .hydrateFromDb()
          .catch(() => {});
      }
    });
    syncChannelRef.current = channel;

    async function bootstrap() {
      const startupErrors: string[] = [];

      // 1. Migrate legacy localStorage question sets if present (R03)
      try {
        await studyRepository.migrateLegacyQuestionSets();
      } catch (err) {
        startupErrors.push(
          err instanceof StorageError
            ? err.message
            : '旧問題集データの移行に失敗しました。元データは削除せず保持しています。'
        );
      }

      // 2. Finalize any leftover active session into interrupted history (R05-5)
      try {
        const finalized = await studyRepository.finalizeLeftoverActiveSession();
        if (
          finalized.status === 'finalized_interrupted' ||
          finalized.status === 'already_completed'
        ) {
          channel.notify({
            type: 'history_changed',
            setId: finalized.history.setId,
            revision: finalized.guardRevision,
          });
          channel.notify({
            type: 'active_session_changed',
            setId: finalized.history.setId,
            revision: finalized.guardRevision,
          });
        } else if (finalized.status === 'cleared_empty') {
          channel.notify({
            type: 'active_session_changed',
            revision: finalized.guardRevision,
          });
        }
      } catch (err) {
        startupErrors.push(
          err instanceof StorageError
            ? err.message
            : '前回の途中状態の履歴保存に失敗しました。元データは削除せず保持しています。'
        );
      }

      // 3. Load latest sets, history meta, and DB guard revision
      try {
        await refreshMetadata(true);
        if (mounted && startupErrors.length > 0) {
          setNotice({
            message: startupErrors.join('\n'),
            isConflict: false,
            hasUnsavedChanges: false,
          });
        }
      } catch (err) {
        if (mounted) {
          const msg =
            err instanceof StorageError
              ? err.message
              : 'データベースの初期化に失敗しました。';
          setNotice({
            message: startupErrors.length > 0 ? [...startupErrors, msg].join('\n') : msg,
            isConflict: false,
            hasUnsavedChanges: false,
          });
        }
      } finally {
        if (mounted) {
          setInitialized(true);
        }
      }
    }

    void bootstrap();

    return () => {
      mounted = false;
      channel.close();
      syncChannelRef.current = null;
    };
    // Intentionally run once on mount; cross-tab listener refreshes latest metadata
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRetrySave = useCallback(async () => {
    const wasPendingClear = getCoordinator().getState().hasPendingClear;
    await getCoordinator().retryPending();
    if (wasPendingClear) {
      const after = getCoordinator().getState();
      if (!after.hasPendingClear && !after.isConflict) {
        setSession(null);
        setView('home');
        void refreshMetadata().catch(() => {});
      }
    }
  }, [getCoordinator, refreshMetadata]);

  const executeStartSession = useCallback(
    async (action: PendingStartAction) => {
      const now = new Date().toISOString();
      const newSessionId = generateId('sess');
      const rootSessionId =
        action.studyType === 'review' && action.rootSessionId
          ? action.rootSessionId
          : newSessionId;

      const nextSession: StudySession = {
        setId: action.set.id,
        setName: action.set.name,
        sessionId: newSessionId,
        rootSessionId,
        sourceSessionId: action.sourceSessionId,
        studyType: action.studyType,
        queue: action.queue,
        currentIndex: 0,
        records: [],
        startedAt: now,
        updatedAt: now,
      };

      setResultOutcome('completed');
      setSession(nextSession);
      setView('study');
      await getCoordinator().startSession(nextSession);
    },
    [getCoordinator]
  );

  const requestStartSession = useCallback(
    (action: PendingStartAction) => {
      const state = getCoordinator().getState();
      if (state.completionStatus === 'saving') {
        return;
      }
      if (
        view === 'result' &&
        (state.completionStatus === 'unsaved' || state.completionStatus === 'conflict')
      ) {
        setPendingDiscard({
          title: '未保存の学習結果を破棄して開始しますか？',
          description:
            state.completionStatus === 'conflict'
              ? `別のタブで学習状態が更新されたため、この学習結果は保存されていません。破棄して「${action.set.name}」を開始しますか？`
              : `この学習結果はまだ保存されていません。破棄して「${action.set.name}」を開始しますか？`,
          confirmLabel: '破棄して開始する',
          onConfirm: () => {
            getCoordinator().discardUnsavedState();
            void executeStartSession(action);
          },
        });
        return;
      }

      void executeStartSession(action);
    },
    [getCoordinator, view, executeStartSession]
  );

  const handleImportSets = useCallback(
    async (newSets: QuestionSet[]): Promise<{ ok: boolean; error?: string }> => {
      try {
        await studyRepository.importQuestionSets(newSets);
        const [sets, metaMap] = await Promise.all([
          studyRepository.getQuestionSets(),
          studyRepository.getAllHistoryMeta(),
        ]);
        setQuestionSets(sets);
        setHistoryMetaBySetId(metaMap);
        syncChannelRef.current?.notify({ type: 'question_sets_changed' });
        return { ok: true };
      } catch (err) {
        const msg =
          err instanceof StorageError
            ? err.message
            : '問題集の保存に失敗しました。読み込みを完了できませんでした。';
        return { ok: false, error: msg };
      }
    },
    []
  );

  const handleDeleteSet = useCallback(
    async (setId: string) => {
      try {
        await getCoordinator().deleteQuestionSet(setId, () =>
          studyRepository.deleteQuestionSet(setId)
        );
        await refreshMetadata();
        if (session?.setId === setId) {
          setSession(null);
          if (view === 'study' || view === 'result') {
            setView('home');
          }
        }
        if (historySetId === setId) {
          setHistorySetId(null);
          setSelectedHistoryId(null);
          setHistoryList([]);
          if (view === 'history' || view === 'history_detail') {
            setView('home');
          }
        }
        setNotice(null);
        syncChannelRef.current?.notify({
          type: 'question_sets_changed',
          setId,
        });
        syncChannelRef.current?.notify({
          type: 'history_changed',
          setId,
        });
      } catch (err) {
        const state = getCoordinator().getState();
        const msg =
          err instanceof StorageError
            ? err.message
            : '問題集の削除に失敗しました。変更は取り消されました。';
        setNotice({
          message: msg,
          isConflict: state.isConflict,
          hasUnsavedChanges: state.hasUnsavedChanges,
        });
      }
    },
    [getCoordinator, historySetId, refreshMetadata, session, setNotice, view]
  );

  const handleStartSet = useCallback(
    (set: QuestionSet, shuffle: boolean) => {
      const queue = shuffle ? shuffleQuestions(set.questions) : [...set.questions];
      requestStartSession({
        set,
        studyType: 'normal',
        queue,
        sourceSessionId: null,
        rootSessionId: null,
      });
    },
    [requestStartSession]
  );

  const handleAnswer = useCallback(
    (result: AnswerResult) => {
      if (!session) return;
      if (getCoordinator().getState().completionStatus === 'saving') return;
      const currentQuestion = session.queue[session.currentIndex];
      if (!currentQuestion) return;

      const updatedRecords = [
        ...session.records,
        { question: currentQuestion, result },
      ];
      const nextIndex = session.currentIndex + 1;
      const updatedSession: StudySession = {
        ...session,
        records: updatedRecords,
        currentIndex: nextIndex,
        updatedAt: new Date().toISOString(),
      };

      if (nextIndex >= session.queue.length) {
        if (getCoordinator().getState().completingSessionId === session.sessionId) {
          return;
        }
        setResultOutcome('completed');
        setSession(updatedSession);
        setView('result');

        void getCoordinator().completeSession({
          setId: updatedSession.setId,
          sessionId: updatedSession.sessionId,
          rootSessionId: updatedSession.rootSessionId,
          sourceSessionId: updatedSession.sourceSessionId,
          studyType: updatedSession.studyType,
          outcome: 'completed',
          totalCount: updatedSession.queue.length,
          startedAt: updatedSession.startedAt,
          completedAt: updatedSession.updatedAt,
          items: toHistoryItems(updatedSession),
        });
        return;
      }

      setSession(updatedSession);
      void getCoordinator().recordProgress(updatedSession);
    },
    [session, getCoordinator]
  );

  const handleUndo = useCallback(() => {
    if (!session || session.currentIndex === 0) return;
    if (getCoordinator().getState().completionStatus === 'saving') return;
    const updatedSession: StudySession = {
      ...session,
      currentIndex: session.currentIndex - 1,
      records: session.records.slice(0, -1),
      updatedAt: new Date().toISOString(),
    };
    setSession(updatedSession);
    void getCoordinator().recordProgress(updatedSession);
  }, [session, getCoordinator]);

  const handleExitStudy = useCallback(async () => {
    if (!session) {
      setView('home');
      return;
    }
    const state = getCoordinator().getState();
    if (state.completionStatus === 'saving' || state.isClearing) {
      return;
    }

    // 0 answered questions -> do not record history; navigate home ONLY after DB delete succeeds
    if (session.records.length === 0) {
      const clearResult = await getCoordinator().clearActiveDbSession();
      if (clearResult.ok) {
        setSession(null);
        setView('home');
        void refreshMetadata().catch(() => {});
      }
      // On failure or conflict, stay on StudyScreen so StorageNoticeBanner offers retry or reload
      return;
    }

    // 1+ answered questions -> save as interrupted history atomically
    setResultOutcome('interrupted');
    await getCoordinator().completeSession({
      setId: session.setId,
      sessionId: session.sessionId,
      rootSessionId: session.rootSessionId,
      sourceSessionId: session.sourceSessionId,
      studyType: session.studyType,
      outcome: 'interrupted',
      totalCount: session.queue.length,
      startedAt: session.startedAt,
      completedAt: new Date().toISOString(),
      items: toHistoryItems(session),
    });

    const after = getCoordinator().getState();
    if (after.completionStatus === 'saved') {
      getCoordinator().resetCompletionViewState();
      setSession(null);
      setView('home');
      void refreshMetadata().catch(() => {});
      return;
    }

    // Save failed or conflicted -> retain unsaved interrupted result on ResultScreen
    // so the user can retry or explicitly confirm discard
    setView('result');
  }, [session, getCoordinator, refreshMetadata]);

  const handleRetryMissed = useCallback(() => {
    if (!session) return;
    const targetSet = questionSets.find((s) => s.id === session.setId);
    if (!targetSet) return;
    const missedQuestions = session.records
      .filter((r) => r.result === 'incorrect' || r.result === 'skipped')
      .map((r) => r.question);
    if (missedQuestions.length === 0) return;

    requestStartSession({
      set: targetSet,
      studyType: 'review',
      queue: missedQuestions,
      sourceSessionId: session.sessionId,
      rootSessionId: session.rootSessionId,
    });
  }, [session, questionSets, requestStartSession]);

  const handleRetryMissedFromHistory = useCallback(
    (history: StudyHistory) => {
      const targetSet = questionSets.find((s) => s.id === history.setId);
      if (!targetSet) return;
      const qMap = new Map(targetSet.questions.map((q) => [q.id, q]));
      const missedQuestions = history.items
        .filter((i) => i.result === 'incorrect' || i.result === 'skipped')
        .map((i) => qMap.get(i.questionId))
        .filter((q): q is QuizQuestion => Boolean(q));
      if (missedQuestions.length === 0) return;

      requestStartSession({
        set: targetSet,
        studyType: 'review',
        queue: missedQuestions,
        sourceSessionId: history.sessionId,
        rootSessionId: history.rootSessionId,
      });
    },
    [questionSets, requestStartSession]
  );

  const handleRestartAll = useCallback(() => {
    if (!session) return;
    const targetSet = questionSets.find((s) => s.id === session.setId);
    if (!targetSet) return;
    requestStartSession({
      set: targetSet,
      studyType: 'normal',
      queue: [...targetSet.questions],
      sourceSessionId: null,
      rootSessionId: null,
    });
  }, [session, questionSets, requestStartSession]);

  const performOpenHistory = useCallback(
    async (set: QuestionSet) => {
      try {
        setHistorySetId(set.id);
        setSelectedHistoryId(null);
        await refreshHistoryForSet(set.id);
        setView('history');
      } catch (err) {
        const state = getCoordinator().getState();
        const msg =
          err instanceof StorageError
            ? err.message
            : '学習履歴の読み込みに失敗しました。';
        setNotice({
          message: msg,
          isConflict: state.isConflict,
          hasUnsavedChanges: state.hasUnsavedChanges,
        });
      }
    },
    [getCoordinator, refreshHistoryForSet, setNotice]
  );

  const handleOpenHistory = useCallback(
    (set: QuestionSet) => {
      const state = getCoordinator().getState();
      if (
        view === 'result' &&
        (state.completionStatus === 'unsaved' || state.completionStatus === 'conflict')
      ) {
        setPendingDiscard({
          title: '未保存の学習結果を破棄しますか？',
          description:
            state.completionStatus === 'conflict'
              ? '別のタブで学習状態が更新されたため、この学習結果は保存されていません。このまま学習履歴を開くと、学習結果が失われます。'
              : 'この学習結果はまだ保存されていません。このまま学習履歴を開くと、学習結果が失われます。',
          confirmLabel: '破棄して移動する',
          onConfirm: () => {
            getCoordinator().discardUnsavedState();
            setSession(null);
            void performOpenHistory(set);
          },
        });
        return;
      }
      if (view === 'result' && state.completionStatus === 'saving') {
        return;
      }
      void performOpenHistory(set);
    },
    [getCoordinator, view, performOpenHistory]
  );

  const handleDeleteHistory = useCallback(
    async (historyId: string) => {
      if (!historySetId) return;
      try {
        await studyRepository.deleteHistoryEntry(historyId);
        const [updatedList, metaMap] = await Promise.all([
          studyRepository.getHistoryForSet(historySetId),
          studyRepository.getAllHistoryMeta(),
        ]);
        setHistoryList(updatedList);
        setHistoryMetaBySetId(metaMap);
        if (selectedHistoryId === historyId) {
          setSelectedHistoryId(null);
          setView('history');
        }
        syncChannelRef.current?.notify({
          type: 'history_changed',
          setId: historySetId,
        });
      } catch (err) {
        const state = getCoordinator().getState();
        const msg =
          err instanceof StorageError
            ? err.message
            : '学習履歴の削除に失敗しました。';
        setNotice({
          message: msg,
          isConflict: state.isConflict,
          hasUnsavedChanges: state.hasUnsavedChanges,
        });
      }
    },
    [getCoordinator, historySetId, selectedHistoryId, setNotice]
  );

  const handleDeleteAllHistory = useCallback(
    async (setId: string) => {
      try {
        await studyRepository.deleteAllHistoryForSet(setId);
        const metaMap = await studyRepository.getAllHistoryMeta();
        setHistoryList([]);
        setHistoryMetaBySetId(metaMap);
        setSelectedHistoryId(null);
        setView('history');
        syncChannelRef.current?.notify({
          type: 'history_changed',
          setId,
        });
      } catch (err) {
        const state = getCoordinator().getState();
        const msg =
          err instanceof StorageError
            ? err.message
            : '学習履歴の全件削除に失敗しました。';
        setNotice({
          message: msg,
          isConflict: state.isConflict,
          hasUnsavedChanges: state.hasUnsavedChanges,
        });
      }
    },
    [getCoordinator, setNotice]
  );

  const performBackHome = useCallback(() => {
    if (view === 'result') {
      getCoordinator().resetCompletionViewState();
    }
    setView('home');
    setSession(null);
    void refreshMetadata().catch(() => {});
  }, [getCoordinator, view, refreshMetadata]);

  const handleBackHome = useCallback(() => {
    const state = getCoordinator().getState();
    if (view === 'result' && state.completionStatus === 'saving') {
      return;
    }
    if (
      view === 'result' &&
      (state.completionStatus === 'unsaved' || state.completionStatus === 'conflict')
    ) {
      setPendingDiscard({
        title: '未保存の学習結果を破棄しますか？',
        description:
          state.completionStatus === 'conflict'
            ? '別のタブで学習状態が更新されたため、この学習結果は保存されていません。このまま問題集一覧へ戻ると、学習結果が失われます。'
            : 'この学習結果はまだ保存されていません。このまま問題集一覧へ戻ると、学習結果が失われます。',
        confirmLabel: '破棄して戻る',
        onConfirm: () => {
          getCoordinator().discardUnsavedState();
          performBackHome();
        },
      });
      return;
    }
    performBackHome();
  }, [getCoordinator, view, performBackHome]);

  const handleDismissStorageNotice = useCallback(() => {
    setNotice(null);
  }, [setNotice]);

  const currentHistorySet = historySetId
    ? questionSets.find((s) => s.id === historySetId) ?? null
    : null;
  const selectedHistory = selectedHistoryId
    ? historyList.find((h) => h.id === selectedHistoryId) ?? null
    : null;

  const iconSrc = `${import.meta.env.BASE_URL}assets/aistudio/___91ac5eb5.png`;

  if (!initialized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF9FC] p-6 text-sm text-[#5A4E73]">
        データを読み込んでいます...
      </div>
    );
  }

  if (view === 'study' && session) {
    return (
      <>
        <StudyScreen
          session={session}
          isSaving={coordState.completionStatus === 'saving' || coordState.isClearing}
          storageNotice={coordState.storageNotice}
          onRetrySave={() => void handleRetrySave()}
          onReloadLatest={handleRequestReloadLatest}
          onAnswer={handleAnswer}
          onUndo={handleUndo}
          onExit={() => void handleExitStudy()}
        />
        <ConfirmDialog
          open={confirmReloadUnsaved}
          title="未保存の変更を破棄して読み込みますか？"
          description="保存されていない学習状態があります。最新状態を読み込むと、このタブの未保存の変更は破棄されます。"
          confirmLabel="破棄して読み込む"
          destructive
          onConfirm={() => {
            setConfirmReloadUnsaved(false);
            void performReloadLatest();
          }}
          onCancel={() => setConfirmReloadUnsaved(false)}
        />
        <OfflineIndicator />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF9FC] text-[#1F1633] pb-safe">
      <header className="sticky top-0 z-20 border-b border-[#E5E0EE] bg-[#FAF9FC]/95 backdrop-blur-md pt-safe">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between gap-8 px-4 md:px-8">
          <button
            type="button"
            onClick={handleBackHome}
            className="inline-flex items-center gap-2 font-display text-lg font-bold tracking-tight text-[#1F1633] whitespace-nowrap shrink-0"
          >
            <img
              src={iconSrc}
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              className="h-8 w-8 shrink-0 object-contain"
              draggable={false}
            />
            なす問
          </button>

          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton />
          </div>
        </div>
      </header>

      {view === 'result' && session ? (
        <ResultScreen
          setName={session.setName}
          studyType={session.studyType}
          outcome={resultOutcome}
          totalQuestionCount={session.queue.length}
          records={session.records}
          completionStatus={coordState.completionStatus}
          storageNotice={coordState.storageNotice}
          onRetrySave={handleRetrySave}
          onReloadLatest={handleRequestReloadLatest}
          onRetryMissed={handleRetryMissed}
          onRestartAll={handleRestartAll}
          onOpenHistory={() => {
            const set = questionSets.find((s) => s.id === session.setId);
            if (set) {
              handleOpenHistory(set);
            }
          }}
          onBackHome={handleBackHome}
        />
      ) : view === 'history_detail' && currentHistorySet && selectedHistory ? (
        <HistoryDetailScreen
          questionSet={currentHistorySet}
          history={selectedHistory}
          allHistoryForSet={historyList}
          onOpenHistory={(entry) => setSelectedHistoryId(entry.id)}
          onRetryMissedFromHistory={handleRetryMissedFromHistory}
          onDeleteHistory={(id) => void handleDeleteHistory(id)}
          onBackToHistory={() => {
            setSelectedHistoryId(null);
            setView('history');
          }}
        />
      ) : view === 'history' && currentHistorySet ? (
        <HistoryScreen
          questionSet={currentHistorySet}
          historyList={historyList}
          onSelectHistory={(entry) => {
            setSelectedHistoryId(entry.id);
            setView('history_detail');
          }}
          onDeleteHistory={(id) => void handleDeleteHistory(id)}
          onDeleteAllHistory={(setId) => void handleDeleteAllHistory(setId)}
          onBackHome={handleBackHome}
        />
      ) : (
        <HomeScreen
          questionSets={questionSets}
          historyMetaBySetId={historyMetaBySetId}
          storageNotice={coordState.storageNotice}
          onDismissStorageNotice={handleDismissStorageNotice}
          onRetrySave={handleRetrySave}
          onReloadLatest={handleRequestReloadLatest}
          onImportSets={handleImportSets}
          onDeleteSet={handleDeleteSet}
          onStartSet={handleStartSet}
          onOpenHistory={handleOpenHistory}
        />
      )}

      <ConfirmDialog
        open={pendingDiscard !== null}
        title={pendingDiscard?.title ?? ''}
        description={pendingDiscard?.description ?? ''}
        confirmLabel={pendingDiscard?.confirmLabel ?? '破棄する'}
        destructive
        onConfirm={() => {
          const action = pendingDiscard;
          setPendingDiscard(null);
          action?.onConfirm();
        }}
        onCancel={() => setPendingDiscard(null)}
      />

      <ConfirmDialog
        open={confirmReloadUnsaved}
        title="未保存の変更を破棄して読み込みますか？"
        description="保存されていない変更があります。最新状態を読み込むと、未保存の変更は破棄されます。"
        confirmLabel="破棄して読み込む"
        destructive
        onConfirm={() => {
          setConfirmReloadUnsaved(false);
          void performReloadLatest();
        }}
        onCancel={() => setConfirmReloadUnsaved(false)}
      />

      <OfflineIndicator />
    </div>
  );
}
