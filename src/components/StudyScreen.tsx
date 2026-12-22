import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  Search,
  SkipForward,
  Undo2,
  X,
} from 'lucide-react';
import type { AnswerResult, StudySession } from '../domain/types';
import { StorageNoticeBanner } from './StorageNoticeBanner';

interface StudyScreenProps {
  session: StudySession;
  isSaving?: boolean;
  storageNotice?: {
    message: string;
    isConflict: boolean;
    hasUnsavedChanges: boolean;
  } | null;
  onRetrySave?: () => void;
  onReloadLatest?: () => void;
  onAnswer: (result: AnswerResult) => void;
  onUndo: () => void;
  onExit: () => void;
}

export const GOOGLE_SEARCH_WINDOW_NAME = 'nasumon_google_search';

export function buildGoogleSearchUrl(questionText: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(questionText)}`;
}

export function openGoogleSearch(questionText: string): void {
  const url = buildGoogleSearchUrl(questionText);
  const popup = window.open(url, GOOGLE_SEARCH_WINDOW_NAME);
  popup?.focus?.();
}

export const StudyScreen: React.FC<StudyScreenProps> = ({
  session,
  isSaving = false,
  storageNotice = null,
  onRetrySave,
  onReloadLatest,
  onAnswer,
  onUndo,
  onExit,
}) => {
  const [answerVisible, setAnswerVisible] = useState(false);

  const currentQuestion = session.queue[session.currentIndex];
  const totalCount = session.queue.length;
  const currentNumber = session.currentIndex + 1;
  const progressRatio = totalCount > 0 ? currentNumber / totalCount : 0;
  const correctCount = session.records.filter((r) => r.result === 'correct').length;
  const incorrectCount = session.records.filter((r) => r.result === 'incorrect').length;
  const skippedCount = session.records.filter((r) => r.result === 'skipped').length;

  useEffect(() => {
    setAnswerVisible(false);
  }, [session.currentIndex, session.setId, session.queue]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isSaving) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        return;
      }

      if (e.key === '1') {
        e.preventDefault();
        onAnswer('correct');
      } else if (e.key === '2') {
        e.preventDefault();
        onAnswer('incorrect');
      } else if (e.key === '3') {
        e.preventDefault();
        onAnswer('skipped');
      } else if (e.key === ' ' && tag !== 'button') {
        e.preventDefault();
        setAnswerVisible((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSaving, onAnswer]);

  if (!currentQuestion) return null;

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF9FC]">
      <header className="sticky top-0 z-20 border-b border-[#E5E0EE] bg-[#FAF9FC]/95 backdrop-blur-md pt-safe">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-4 px-4 md:h-16 md:px-6">
          <button
            type="button"
            disabled={isSaving}
            onClick={onExit}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-2.5 py-2 text-sm font-medium text-[#4A3F60] transition-colors hover:bg-[#EFEAF7] hover:text-[#1F1633] disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D28D9]"
          >
            <ArrowLeft className="h-4 w-4" />
            {isSaving ? '保存中...' : '一覧に戻る'}
          </button>

          <p className="min-w-0 truncate text-center font-display text-sm font-bold text-[#1F1633] md:text-base">
            {session.setName}
            {session.studyType === 'review' ? '（復習）' : ''}
          </p>

          <span className="shrink-0 whitespace-nowrap tabular-nums text-sm font-semibold text-[#6D28D9]">
            {currentNumber} / {totalCount}
          </span>
        </div>

        <div className="h-1 w-full overflow-hidden bg-[#EAE5F3]">
          <div
            className="h-full origin-left bg-[#6D28D9] transition-transform duration-200 ease-out"
            style={{ transform: `scaleX(${progressRatio})` }}
          />
        </div>

        <div
          aria-label="現在の集計"
          className="mx-auto flex max-w-4xl items-center justify-center gap-x-3 px-3 py-2 text-xs tabular-nums sm:gap-x-6 sm:text-sm"
        >
          <span className="whitespace-nowrap font-semibold text-[#1F1633]">
            出題 {currentNumber}
          </span>
          <span aria-hidden="true" className="text-[#C7BDD9]">·</span>
          <span className="whitespace-nowrap font-semibold text-[#047857]">
            正解 {correctCount}
          </span>
          <span aria-hidden="true" className="text-[#C7BDD9]">·</span>
          <span className="whitespace-nowrap font-semibold text-[#BE123C]">
            不正解 {incorrectCount}
          </span>
          <span aria-hidden="true" className="text-[#C7BDD9]">·</span>
          <span className="whitespace-nowrap font-semibold text-[#475569]">
            スキップ {skippedCount}
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-4 py-6 pb-10 md:gap-6 md:px-6 md:py-10">
        {storageNotice && (
          <StorageNoticeBanner
            message={storageNotice.message}
            isConflict={storageNotice.isConflict}
            hasUnsavedChanges={storageNotice.hasUnsavedChanges}
            onRetrySave={onRetrySave}
            onReloadLatest={onReloadLatest}
          />
        )}

        {/* 1. 問題 */}
        <section
          aria-label="問題"
          className="flex min-h-[180px] flex-col justify-center rounded-3xl border border-[#E5E0EE] bg-white px-6 py-8 md:min-h-[220px] md:px-10 md:py-12"
        >
          <p className="mb-3 text-xs font-medium text-[#6B5F82] tabular-nums">
            問題 {currentNumber}
          </p>
          <p className="whitespace-pre-wrap text-2xl font-medium leading-relaxed text-[#1F1633] md:text-3xl">
            {currentQuestion.questionText}
          </p>
        </section>

        {/* 2. 正解・不正解・スキップの各ボタン */}
        <section
          aria-label="回答の記録"
          className="grid grid-cols-3 gap-3 md:gap-4"
        >
          <button
            type="button"
            disabled={isSaving}
            onClick={() => onAnswer('correct')}
            className="inline-flex min-h-[60px] flex-col items-center justify-center gap-1 rounded-2xl bg-[#047857] px-3 py-3 text-sm font-bold text-white transition-all hover:bg-[#065F46] active:scale-[0.98] disabled:opacity-50 sm:flex-row sm:gap-2 sm:text-base md:min-h-[68px] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#047857]"
          >
            <Check className="h-5 w-5 shrink-0" />
            正解
          </button>

          <button
            type="button"
            disabled={isSaving}
            onClick={() => onAnswer('incorrect')}
            className="inline-flex min-h-[60px] flex-col items-center justify-center gap-1 rounded-2xl bg-[#BE123C] px-3 py-3 text-sm font-bold text-white transition-all hover:bg-[#9F1239] active:scale-[0.98] disabled:opacity-50 sm:flex-row sm:gap-2 sm:text-base md:min-h-[68px] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#BE123C]"
          >
            <X className="h-5 w-5 shrink-0" />
            不正解
          </button>

          <button
            type="button"
            disabled={isSaving}
            onClick={() => onAnswer('skipped')}
            className="inline-flex min-h-[60px] flex-col items-center justify-center gap-1 rounded-2xl border border-[#CBD5E1] bg-white px-3 py-3 text-sm font-bold text-[#334155] transition-all hover:bg-[#F1F5F9] active:scale-[0.98] disabled:opacity-50 sm:flex-row sm:gap-2 sm:text-base md:min-h-[68px] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#475569]"
          >
            <SkipForward className="h-5 w-5 shrink-0" />
            スキップ
          </button>
        </section>

        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => openGoogleSearch(currentQuestion.questionText)}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-[#E5E0EE] bg-white px-4 py-2.5 text-sm font-semibold text-[#4A3F60] transition-colors hover:bg-[#F4F1FA] hover:text-[#6D28D9] active:scale-[0.98] sm:w-auto sm:min-w-[200px] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D28D9]"
          >
            <Search className="h-4 w-4 shrink-0" />
            Googleで検索
          </button>
        </div>

        {/* 3. 回答（タップで見えるようにする） */}
        <section aria-label="回答">
          <button
            type="button"
            onClick={() => setAnswerVisible((prev) => !prev)}
            aria-expanded={answerVisible}
            className={`flex min-h-[150px] w-full flex-col justify-center rounded-3xl px-6 py-8 text-left transition-colors md:min-h-[176px] md:px-10 md:py-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D28D9] ${
              answerVisible
                ? 'border border-[#D7CEE8] bg-white'
                : 'items-center border border-dashed border-[#C7BDD9] bg-[#F4F1FA] text-center hover:bg-[#ECE7F6]'
            }`}
          >
            {answerVisible ? (
              <>
                <div className="mb-3 flex w-full items-center justify-between text-xs text-[#6B5F82]">
                  <span className="font-semibold text-[#6D28D9]">回答</span>
                  <span className="inline-flex items-center gap-1">
                    <EyeOff className="h-3.5 w-3.5" />
                    タップで隠す
                  </span>
                </div>
                <p className="whitespace-pre-wrap text-xl font-bold leading-relaxed text-[#1F1633] md:text-2xl">
                  {currentQuestion.answerText}
                </p>
              </>
            ) : (
              <div className="flex flex-col items-center gap-2 text-[#5A4E73]">
                <Eye className="h-6 w-6 text-[#6D28D9]" />
                <span className="text-base font-semibold md:text-lg">
                  タップして回答を表示
                </span>
              </div>
            )}
          </button>
        </section>

        {session.currentIndex > 0 && (
          <div className="mt-2 flex justify-center">
            <button
              type="button"
              disabled={isSaving}
              onClick={onUndo}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium text-[#6B5F82] transition-colors hover:bg-[#EFEAF7] hover:text-[#1F1633] disabled:opacity-50"
            >
              <Undo2 className="h-3.5 w-3.5" />
              1つ前の問題に戻る
            </button>
          </div>
        )}
      </main>
    </div>
  );
};
