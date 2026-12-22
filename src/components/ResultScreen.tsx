import React from 'react';
import {
  ArrowLeft,
  Check,
  History,
  RotateCcw,
  SkipForward,
  X,
} from 'lucide-react';
import type { AnswerResult, StudyOutcome, StudyRecord, StudyType } from '../domain/types';
import type { CompletionStatus } from '../storage/sessionCoordinator';
import { StorageNoticeBanner } from './StorageNoticeBanner';

interface ResultScreenProps {
  setName: string;
  studyType: StudyType;
  outcome?: StudyOutcome;
  totalQuestionCount?: number;
  records: StudyRecord[];
  completionStatus: CompletionStatus;
  storageNotice?: {
    message: string;
    isConflict: boolean;
    hasUnsavedChanges: boolean;
  } | null;
  onRetrySave?: () => void;
  onReloadLatest?: () => void;
  onRetryMissed: () => void;
  onRestartAll: () => void;
  onOpenHistory: () => void;
  onBackHome: () => void;
}

const RESULT_LABEL: Record<AnswerResult, { text: string; className: string; icon: React.ReactNode }> = {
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

export const ResultScreen: React.FC<ResultScreenProps> = ({
  setName,
  studyType,
  outcome = 'completed',
  totalQuestionCount,
  records,
  completionStatus,
  storageNotice = null,
  onRetrySave,
  onReloadLatest,
  onRetryMissed,
  onRestartAll,
  onOpenHistory,
  onBackHome,
}) => {
  const isInterrupted = outcome === 'interrupted';
  const totalCount = totalQuestionCount ?? records.length;
  const correctCount = records.filter((r) => r.result === 'correct').length;
  const incorrectCount = records.filter((r) => r.result === 'incorrect').length;
  const skippedCount = records.filter((r) => r.result === 'skipped').length;
  const missedCount = incorrectCount + skippedCount;
  const isSaving = completionStatus === 'saving';
  const isConflict = completionStatus === 'conflict' || Boolean(storageNotice?.isConflict);
  const isUnsaved = completionStatus === 'unsaved' || isConflict;

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-8 md:px-8 md:py-12">
      {storageNotice && (
        <div className="mb-5">
          <StorageNoticeBanner
            message={storageNotice.message}
            isConflict={isConflict}
            hasUnsavedChanges={storageNotice.hasUnsavedChanges || isUnsaved}
            onRetrySave={isConflict ? undefined : onRetrySave}
            onReloadLatest={onReloadLatest}
          />
        </div>
      )}

      <div className="rounded-3xl border border-[#E5E0EE] bg-white p-6 md:p-10">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-[#6B5F82] tabular-nums">
              {setName} · {studyType === 'review' ? '復習' : '通常学習'}
              {isInterrupted ? ` · 回答済み ${records.length} / 出題 ${totalCount}問` : ''}
            </p>
            <h1 className="mt-1 font-display text-3xl font-bold text-[#1F1633] md:text-4xl">
              {isInterrupted ? '途中終了の結果' : '結果まとめ'}
            </h1>
          </div>
          {completionStatus === 'saving' && (
            <p role="status" className="text-xs font-semibold text-[#6B5F82]">
              履歴を保存しています...
            </p>
          )}
          {completionStatus === 'saved' && (
            <p role="status" className="inline-flex items-center gap-1 text-xs font-semibold text-[#047857]">
              <Check className="h-3.5 w-3.5" />
              履歴に保存しました
            </p>
          )}
          {completionStatus === 'unsaved' && (
            <p role="status" className="text-xs font-semibold text-[#BE123C]">
              未保存（保存に失敗しました）
            </p>
          )}
          {completionStatus === 'conflict' && (
            <p role="status" className="text-xs font-semibold text-amber-800">
              未保存（競合が発生しました）
            </p>
          )}
        </div>

        <div className="mt-8 grid grid-cols-3 divide-x divide-[#EAE5F3] border-y border-[#EAE5F3] py-6 text-center">
          <div>
            <p className="text-xs font-semibold text-[#047857]">正解</p>
            <p className="mt-1.5 font-display text-3xl font-bold text-[#1F1633] tabular-nums md:text-4xl">
              {correctCount}
            </p>
          </div>
          <div>
            <p className="text-xs font-semibold text-[#BE123C]">不正解</p>
            <p className="mt-1.5 font-display text-3xl font-bold text-[#1F1633] tabular-nums md:text-4xl">
              {incorrectCount}
            </p>
          </div>
          <div>
            <p className="text-xs font-semibold text-[#475569]">スキップ</p>
            <p className="mt-1.5 font-display text-3xl font-bold text-[#1F1633] tabular-nums md:text-4xl">
              {skippedCount}
            </p>
          </div>
        </div>

        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          {missedCount > 0 && (
            <button
              type="button"
              disabled={isSaving}
              onClick={onRetryMissed}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl bg-[#6D28D9] px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-[#5B21B6] disabled:opacity-50 whitespace-nowrap"
            >
              <RotateCcw className="h-4 w-4" />
              不正解・スキップをやり直す（{missedCount}問）
            </button>
          )}
          <button
            type="button"
            disabled={isSaving}
            onClick={onRestartAll}
            className={`inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl px-5 py-3 text-sm font-bold transition-colors disabled:opacity-50 whitespace-nowrap ${
              missedCount > 0
                ? 'border border-[#DDD6EB] bg-white text-[#1F1633] hover:bg-[#F4F1FA]'
                : 'bg-[#6D28D9] text-white hover:bg-[#5B21B6]'
            }`}
          >
            <RotateCcw className="h-4 w-4" />
            最初からもう一度
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={onOpenHistory}
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-2xl border border-[#E5E0EE] bg-white px-5 py-3 text-sm font-medium text-[#4A3F60] transition-colors hover:bg-[#F4F1FA] hover:text-[#1F1633] disabled:opacity-50 whitespace-nowrap"
          >
            <History className="h-4 w-4" />
            学習履歴
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={onBackHome}
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-2xl px-5 py-3 text-sm font-medium text-[#5A4E73] transition-colors hover:bg-[#F4F1FA] hover:text-[#1F1633] disabled:opacity-50 whitespace-nowrap"
          >
            <ArrowLeft className="h-4 w-4" />
            問題集一覧へ
          </button>
        </div>
      </div>

      <section className="mt-10" aria-labelledby="review-heading">
        <div className="mb-4 flex items-baseline justify-between border-b border-[#E5E0EE] pb-3">
          <h2
            id="review-heading"
            className="font-display text-xl font-bold text-[#1F1633]"
          >
            問題ごとの結果
          </h2>
          <span className="tabular-nums text-sm text-[#6B5F82]">
            {records.length}問
          </span>
        </div>

        <ol className="divide-y divide-[#EAE5F3] rounded-3xl border border-[#E5E0EE] bg-white">
          {records.map((record, index) => {
            const meta = RESULT_LABEL[record.result];
            return (
              <li key={`${record.question.id}-${index}`} className="px-5 py-5 md:px-6">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="tabular-nums text-[#6B5F82]">
                    問題 {index + 1}
                  </span>
                  <span className={`inline-flex items-center gap-1 font-semibold ${meta.className}`}>
                    {meta.icon}
                    {meta.text}
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-[15px] font-medium leading-relaxed text-[#1F1633]">
                  {record.question.questionText}
                </p>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[#5A4E73]">
                  回答: <span className="font-semibold text-[#1F1633]">{record.question.answerText}</span>
                </p>
              </li>
            );
          })}
        </ol>
      </section>
    </main>
  );
};
