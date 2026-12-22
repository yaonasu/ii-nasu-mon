import React, { useState } from 'react';
import { ArrowLeft, ChevronRight, Trash2 } from 'lucide-react';
import type { QuestionSet, StudyHistory } from '../domain/types';
import { ConfirmDialog } from './ConfirmDialog';

interface HistoryScreenProps {
  questionSet: QuestionSet;
  historyList: StudyHistory[];
  onSelectHistory: (history: StudyHistory) => void;
  onDeleteHistory: (historyId: string) => void;
  onDeleteAllHistory: (setId: string) => void;
  onBackHome: () => void;
}

export function formatStudyDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatAccuracy(correct: number, total: number): string {
  if (total <= 0) return '0%';
  return `${Math.round((correct / total) * 100)}%`;
}

export const HistoryScreen: React.FC<HistoryScreenProps> = ({
  questionSet,
  historyList,
  onSelectHistory,
  onDeleteHistory,
  onDeleteAllHistory,
  onBackHome,
}) => {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6 md:px-8 md:py-10">
      <div className="mb-6 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackHome}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-2.5 py-2 text-sm font-medium text-[#4A3F60] transition-colors hover:bg-[#EFEAF7] hover:text-[#1F1633] whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="h-4 w-4" />
          一覧に戻る
        </button>

        {historyList.length > 0 && (
          <button
            type="button"
            onClick={() => setConfirmDeleteAll(true)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-50 whitespace-nowrap shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
            履歴を全件削除
          </button>
        )}
      </div>

      <div className="border-b border-[#1F1633]/80 pb-2">
        <p className="truncate text-xs text-[#6B5F82]">{questionSet.name}</p>
        <div className="mt-0.5 flex items-baseline justify-between gap-3">
          <h1 className="font-display text-xl font-bold text-[#1F1633] md:text-2xl">
            学習履歴
          </h1>
          <span className="tabular-nums text-sm text-[#6B5F82]">
            {historyList.length}件
          </span>
        </div>
      </div>

      {historyList.length === 0 ? (
        <div className="mt-8 rounded-3xl border border-dashed border-[#D6CEE4] bg-white/70 px-6 py-12 text-center">
          <p className="text-[15px] text-[#3B3054]">まだ学習履歴がありません</p>
          <p className="mt-1.5 text-xs text-[#6B5F82]">
            問題集を学習すると（途中終了を含む）、ここに履歴が記録されます。
          </p>
        </div>
      ) : (
        <ul className="mt-6 divide-y divide-[#EAE5F3] rounded-3xl border border-[#E5E0EE] bg-white">
          {historyList.map((entry) => {
            const isInterrupted = entry.outcome === 'interrupted';
            const accuracy = formatAccuracy(entry.correctCount, entry.answeredCount);
            const isReview = entry.studyType === 'review';
            return (
              <li
                key={entry.id}
                className="flex items-center gap-2 px-4 py-4 sm:px-6"
              >
                <button
                  type="button"
                  onClick={() => onSelectHistory(entry)}
                  className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-2xl p-1 text-left transition-colors hover:bg-[#FAF9FC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D28D9]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#6B5F82] tabular-nums">
                      <span className="font-medium text-[#1F1633]">
                        {formatStudyDateTime(entry.completedAt)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          isReview
                            ? 'font-semibold text-[#6D28D9]'
                            : 'font-semibold text-[#4A3F60]'
                        }
                      >
                        {isReview ? '復習' : '通常学習'}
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
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums sm:text-sm">
                      {isInterrupted ? (
                        <span className="text-[#1F1633]">
                          回答 {entry.answeredCount} / 出題 {entry.totalCount}
                        </span>
                      ) : (
                        <span className="text-[#1F1633]">
                          出題 {entry.totalCount}
                        </span>
                      )}
                      <span className="font-semibold text-[#047857]">
                        正解 {entry.correctCount}
                      </span>
                      <span className="font-semibold text-[#BE123C]">
                        不正解 {entry.incorrectCount}
                      </span>
                      <span className="font-semibold text-[#475569]">
                        スキップ {entry.skippedCount}
                      </span>
                      <span aria-hidden="true" className="text-[#C7BDD9]">
                        /
                      </span>
                      <span className="font-bold text-[#1F1633]">
                        正答率 {accuracy}
                      </span>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[#7A6F8F]" />
                </button>

                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(entry.id)}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#7A6F8F] transition-colors hover:bg-rose-50 hover:text-rose-700"
                  title="この履歴を削除"
                  aria-label="この履歴を削除"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={confirmDeleteId !== null}
        title="履歴を削除しますか？"
        description="この学習履歴を削除します。削除した履歴は元に戻せません。"
        confirmLabel="削除する"
        destructive
        onConfirm={() => {
          if (confirmDeleteId) {
            onDeleteHistory(confirmDeleteId);
          }
          setConfirmDeleteId(null);
        }}
        onCancel={() => setConfirmDeleteId(null)}
      />

      <ConfirmDialog
        open={confirmDeleteAll}
        title="履歴を全件削除しますか？"
        description={`「${questionSet.name}」の学習履歴（${historyList.length}件）をすべて削除します。問題集本体は削除されません。`}
        confirmLabel="全件削除する"
        destructive
        onConfirm={() => {
          onDeleteAllHistory(questionSet.id);
          setConfirmDeleteAll(false);
        }}
        onCancel={() => setConfirmDeleteAll(false)}
      />
    </main>
  );
};
