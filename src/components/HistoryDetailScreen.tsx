import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  RotateCcw,
  SkipForward,
  Trash2,
  X,
} from 'lucide-react';
import type { AnswerResult, QuestionSet, StudyHistory } from '../domain/types';
import { ConfirmDialog } from './ConfirmDialog';
import { formatAccuracy, formatStudyDateTime } from './HistoryScreen';

interface HistoryDetailScreenProps {
  questionSet: QuestionSet;
  history: StudyHistory;
  allHistoryForSet: StudyHistory[];
  onOpenHistory: (history: StudyHistory) => void;
  onRetryMissedFromHistory: (history: StudyHistory) => void;
  onDeleteHistory: (historyId: string) => void;
  onBackToHistory: () => void;
}

const RESULT_LABEL: Record<
  AnswerResult,
  { text: string; className: string; icon: React.ReactNode }
> = {
  correct: {
    text: '正解',
    className: 'text-[#047857]',
    icon: <Check className="h-4 w-4 shrink-0" />,
  },
  incorrect: {
    text: '不正解',
    className: 'text-[#BE123C]',
    icon: <X className="h-4 w-4 shrink-0" />,
  },
  skipped: {
    text: 'スキップ',
    className: 'text-[#475569]',
    icon: <SkipForward className="h-4 w-4 shrink-0" />,
  },
};

export const HistoryDetailScreen: React.FC<HistoryDetailScreenProps> = ({
  questionSet,
  history,
  allHistoryForSet,
  onOpenHistory,
  onRetryMissedFromHistory,
  onDeleteHistory,
  onBackToHistory,
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);

  const questionMap = useMemo(() => {
    const map = new Map<string, { questionText: string; answerText: string }>();
    for (const q of questionSet.questions) {
      map.set(q.id, { questionText: q.questionText, answerText: q.answerText });
    }
    return map;
  }, [questionSet.questions]);

  const rootHistory = useMemo(() => {
    if (history.studyType !== 'review') return null;
    return (
      allHistoryForSet.find((h) => h.sessionId === history.rootSessionId) ?? null
    );
  }, [allHistoryForSet, history]);

  const relatedReviews = useMemo(() => {
    if (history.studyType !== 'normal') return [];
    return allHistoryForSet
      .filter(
        (h) => h.studyType === 'review' && h.rootSessionId === history.sessionId
      )
      .sort((a, b) => a.completedAt.localeCompare(b.completedAt));
  }, [allHistoryForSet, history]);

  const isInterrupted = history.outcome === 'interrupted';
  const missedCount = history.incorrectCount + history.skippedCount;
  const accuracy = formatAccuracy(history.correctCount, history.answeredCount);

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6 md:px-8 md:py-10">
      <div className="mb-6 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToHistory}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-2.5 py-2 text-sm font-medium text-[#4A3F60] transition-colors hover:bg-[#EFEAF7] hover:text-[#1F1633] whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="h-4 w-4" />
          履歴一覧へ
        </button>

        <button
          type="button"
          onClick={() => setConfirmDelete(true)}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-50 whitespace-nowrap shrink-0"
        >
          <Trash2 className="h-3.5 w-3.5" />
          この履歴を削除
        </button>
      </div>

      <section className="rounded-3xl border border-[#E5E0EE] bg-white p-6 md:p-8">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#6B5F82] tabular-nums">
          <span>{questionSet.name}</span>
          <span aria-hidden="true">·</span>
          <span
            className={
              history.studyType === 'review'
                ? 'font-semibold text-[#6D28D9]'
                : 'font-semibold text-[#4A3F60]'
            }
          >
            {history.studyType === 'review' ? '復習' : '通常学習'}
          </span>
          <span aria-hidden="true">·</span>
          <span
            className={
              isInterrupted
                ? 'font-semibold text-amber-800'
                : 'font-semibold text-[#047857]'
            }
          >
            {isInterrupted ? '途中終了' : '完了'}
          </span>
          <span aria-hidden="true">·</span>
          <span>{formatStudyDateTime(history.completedAt)}</span>
        </div>

        <h1 className="mt-1.5 font-display text-2xl font-bold text-[#1F1633] md:text-3xl">
          学習履歴の詳細
        </h1>

        <div className="mt-6 grid grid-cols-2 gap-4 border-y border-[#EAE5F3] py-5 text-center tabular-nums sm:grid-cols-5">
          <div>
            <p className="text-xs font-medium text-[#6B5F82]">
              {isInterrupted ? '回答 / 出題' : '出題'}
            </p>
            <p className="mt-1 font-display text-2xl font-bold text-[#1F1633]">
              {isInterrupted
                ? `${history.answeredCount} / ${history.totalCount}`
                : history.totalCount}
            </p>
          </div>
          <div>
            <p className="text-xs font-semibold text-[#047857]">正解</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#1F1633]">
              {history.correctCount}
            </p>
          </div>
          <div>
            <p className="text-xs font-semibold text-[#BE123C]">不正解</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#1F1633]">
              {history.incorrectCount}
            </p>
          </div>
          <div>
            <p className="text-xs font-semibold text-[#475569]">スキップ</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#1F1633]">
              {history.skippedCount}
            </p>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <p className="text-xs font-medium text-[#6B5F82]">正答率</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#1F1633]">
              {accuracy}
            </p>
          </div>
        </div>

        {history.studyType === 'review' && (
          <div className="mt-4 text-xs text-[#5A4E73]">
            <span>元の通常学習: </span>
            {rootHistory ? (
              <button
                type="button"
                onClick={() => onOpenHistory(rootHistory)}
                className="font-semibold text-[#6D28D9] hover:underline tabular-nums"
              >
                {formatStudyDateTime(rootHistory.completedAt)}（
                {rootHistory.outcome === 'interrupted' ? '途中終了' : '完了'} · 正答率{' '}
                {formatAccuracy(rootHistory.correctCount, rootHistory.answeredCount)}）
              </button>
            ) : (
              <span className="text-[#7A6F8F]">削除済みまたは見つかりません</span>
            )}
          </div>
        )}

        {relatedReviews.length > 0 && (
          <div className="mt-4 text-xs text-[#5A4E73]">
            <p className="font-semibold text-[#4A3F60]">
              関連する復習（{relatedReviews.length}件）
            </p>
            <ul className="mt-1.5 space-y-1">
              {relatedReviews.map((rev) => (
                <li key={rev.id}>
                  <button
                    type="button"
                    onClick={() => onOpenHistory(rev)}
                    className="text-[#6D28D9] hover:underline tabular-nums"
                  >
                    {formatStudyDateTime(rev.completedAt)}（
                    {rev.outcome === 'interrupted' ? '途中終了' : '完了'}） · 正解{' '}
                    {rev.correctCount} / 不正解 {rev.incorrectCount} / スキップ{' '}
                    {rev.skippedCount}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {missedCount > 0 && (
          <div className="mt-6">
            <button
              type="button"
              onClick={() => onRetryMissedFromHistory(history)}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#6D28D9] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#5B21B6] whitespace-nowrap"
            >
              <RotateCcw className="h-4 w-4" />
              不正解・スキップを復習する（{missedCount}問）
            </button>
          </div>
        )}
      </section>

      <section className="mt-8" aria-labelledby="detail-items-heading">
        <div className="mb-4 flex items-baseline justify-between border-b border-[#E5E0EE] pb-3">
          <h2
            id="detail-items-heading"
            className="font-display text-lg font-bold text-[#1F1633] md:text-xl"
          >
            {isInterrupted ? '回答済みの問題' : '問題ごとの判定'}
          </h2>
          <span className="tabular-nums text-sm text-[#6B5F82]">
            {isInterrupted
              ? `${history.answeredCount} / ${history.totalCount}問回答`
              : `${history.items.length}問`}
          </span>
        </div>

        <ol className="divide-y divide-[#EAE5F3] rounded-3xl border border-[#E5E0EE] bg-white">
          {history.items.map((item, index) => {
            const meta = RESULT_LABEL[item.result];
            const question = questionMap.get(item.questionId);
            return (
              <li key={`${item.questionId}-${index}`} className="px-5 py-5 md:px-6">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="tabular-nums text-[#6B5F82]">
                    問題 {index + 1}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 font-semibold ${meta.className}`}
                  >
                    {meta.icon}
                    {meta.text}
                  </span>
                </div>
                {question ? (
                  <>
                    <p className="mt-2 whitespace-pre-wrap text-[15px] font-medium leading-relaxed text-[#1F1633]">
                      {question.questionText}
                    </p>
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[#5A4E73]">
                      回答:{' '}
                      <span className="font-semibold text-[#1F1633]">
                        {question.answerText}
                      </span>
                    </p>
                  </>
                ) : (
                  <p className="mt-2 text-sm text-[#7A6F8F]">
                    対応する問題データが見つかりませんでした。
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      </section>

      <ConfirmDialog
        open={confirmDelete}
        title="この履歴を削除しますか？"
        description="この学習履歴を削除します。削除した履歴は元に戻せません。"
        confirmLabel="削除する"
        destructive
        onConfirm={() => {
          setConfirmDelete(false);
          onDeleteHistory(history.id);
        }}
        onCancel={() => setConfirmDelete(false)}
      />
    </main>
  );
};
