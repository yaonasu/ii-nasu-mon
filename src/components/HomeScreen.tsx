import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileJson,
  History,
  Play,
  Shuffle,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  buildSampleJsonTemplate,
  exportQuestionSetJson,
  parseQuestionSetJson,
  sanitizeExportFileName,
} from '../domain/questionSet';
import type { QuestionSet, QuestionSetMeta } from '../domain/types';
import { ConfirmDialog } from './ConfirmDialog';
import { StorageNoticeBanner } from './StorageNoticeBanner';

interface HomeScreenProps {
  questionSets: QuestionSet[];
  historyMetaBySetId: Record<string, QuestionSetMeta>;
  storageNotice: {
    message: string;
    isConflict: boolean;
    hasUnsavedChanges: boolean;
  } | null;
  onDismissStorageNotice: () => void;
  onRetrySave: () => void;
  onReloadLatest: () => void;
  onImportSets: (sets: QuestionSet[]) => Promise<{ ok: boolean; error?: string }>;
  onDeleteSet: (setId: string) => Promise<void>;
  onStartSet: (set: QuestionSet, shuffle: boolean) => void;
  onOpenHistory: (set: QuestionSet) => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  questionSets,
  historyMetaBySetId,
  storageNotice,
  onDismissStorageNotice,
  onRetrySave,
  onReloadLatest,
  onImportSets,
  onDeleteSet,
  onStartSet,
  onOpenHistory,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [deleteTargetSet, setDeleteTargetSet] = useState<QuestionSet | null>(null);

  const handleFiles = async (files: FileList | File[]) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    const fileArray = Array.from(files);
    if (fileArray.length === 0) return;

    const parsedSets: QuestionSet[] = [];
    const errors: string[] = [];

    for (const file of fileArray) {
      try {
        const text = await file.text();
        const result = parseQuestionSetJson(text);
        if (result.ok) {
          parsedSets.push(result.questionSet);
        } else {
          errors.push(`${file.name}: ${result.error}`);
        }
      } catch {
        errors.push(`${file.name}: ファイルの読み込みに失敗しました。`);
      }
    }

    if (parsedSets.length > 0) {
      setIsImporting(true);
      try {
        const saveResult = await onImportSets(parsedSets);
        if (saveResult.ok) {
          if (parsedSets.length === 1) {
            setSuccessMessage(
              `「${parsedSets[0].name}」（${parsedSets[0].questions.length}問）を読み込みました。`
            );
          } else {
            setSuccessMessage(`${parsedSets.length}件の問題集を読み込みました。`);
          }
        } else {
          errors.push(
            saveResult.error ?? '問題集の保存に失敗しました。読み込みを完了できませんでした。'
          );
        }
      } finally {
        setIsImporting(false);
      }
    }

    if (errors.length > 0) {
      setErrorMessage(errors.join('\n'));
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleFiles(e.target.files);
      e.target.value = '';
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFiles(e.dataTransfer.files);
    }
  };

  const triggerDownload = (content: string, fileName: string) => {
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportSet = (set: QuestionSet) => {
    triggerDownload(exportQuestionSetJson(set), sanitizeExportFileName(set.name));
  };

  const handleDownloadSample = () => {
    triggerDownload(buildSampleJsonTemplate(), 'sample-questions.json');
  };

  const heroImageSrc = `${import.meta.env.BASE_URL}assets/aistudio/image_49c0ae57.png`;

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6 md:px-8 md:py-10">
      <section aria-label="問題集">
        <img
          src={heroImageSrc}
          alt=""
          aria-hidden="true"
          width={804}
          height={451}
          draggable={false}
          className="mx-auto block h-auto w-full max-w-full object-contain"
        />

        {storageNotice && (
          <div className="mt-5">
            <StorageNoticeBanner
              message={storageNotice.message}
              isConflict={storageNotice.isConflict}
              hasUnsavedChanges={storageNotice.hasUnsavedChanges}
              onRetrySave={
                !storageNotice.isConflict && storageNotice.hasUnsavedChanges
                  ? onRetrySave
                  : undefined
              }
              onReloadLatest={storageNotice.isConflict ? onReloadLatest : undefined}
              onDismiss={onDismissStorageNotice}
            />
          </div>
        )}

        <div className="mt-6">
          {questionSets.length === 0 ? (
            <p className="text-[15px] text-[#3B3054]">まだ問題集がありません</p>
          ) : (
            <ul className="divide-y divide-[#EAE5F3] rounded-3xl border border-[#E5E0EE] bg-white">
              {questionSets.map((set) => {
                const meta = historyMetaBySetId[set.id];
                return (
                  <li
                    key={set.id}
                    className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between md:px-6"
                  >
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate font-display text-base font-bold text-[#1F1633] md:text-lg">
                        {set.name}
                      </h2>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#6B5F82] tabular-nums">
                        <span>{set.questions.length}問</span>
                        {meta && meta.historyCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>履歴 {meta.historyCount}件</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2">
                      <button
                        type="button"
                        onClick={() => onStartSet(set, false)}
                        className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#6D28D9] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#5B21B6] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D28D9]"
                      >
                        <Play className="h-4 w-4" />
                        はじめる
                      </button>
                      <button
                        type="button"
                        onClick={() => onStartSet(set, true)}
                        className="inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl border border-[#E5E0EE] text-[#4A3F60] transition-colors hover:bg-[#F4F1FA] hover:text-[#6D28D9] shrink-0"
                        title="シャッフルして始める"
                        aria-label={`${set.name}をシャッフルして始める`}
                      >
                        <Shuffle className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenHistory(set)}
                        className="inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl border border-[#E5E0EE] text-[#4A3F60] transition-colors hover:bg-[#F4F1FA] hover:text-[#6D28D9] shrink-0"
                        title="学習履歴を見る"
                        aria-label={`${set.name}の学習履歴を見る`}
                      >
                        <History className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportSet(set)}
                        className="inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl border border-[#E5E0EE] text-[#4A3F60] transition-colors hover:bg-[#F4F1FA] hover:text-[#6D28D9] shrink-0"
                        title="JSONでエクスポート"
                        aria-label={`${set.name}をJSONでエクスポート`}
                      >
                        <Download className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTargetSet(set)}
                        className="inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl text-[#7A6F8F] transition-colors hover:bg-rose-50 hover:text-rose-700 shrink-0"
                        title="この問題集を削除"
                        aria-label={`${set.name}を削除`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          multiple
          onChange={handleFileChange}
          className="hidden"
        />

        <div className="mt-6">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`rounded-3xl border border-dashed p-6 text-center transition-colors ${
              isDragging
                ? 'border-[#6D28D9] bg-[#F3EEFF]'
                : 'border-[#CFC7DF] bg-white'
            }`}
          >
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[#F4F1FA] text-[#6D28D9]">
              <FileJson className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-semibold text-[#1F1633]">
              ここにJSONファイルをドロップ
            </p>
            <p className="mt-1 text-xs text-[#6B5F82]">
              複数ファイルの同時読み込みにも対応しています
            </p>
            <button
              type="button"
              disabled={isImporting}
              onClick={() => fileInputRef.current?.click()}
              className="mt-5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#1F1633] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#32254F] disabled:opacity-60 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D28D9]"
            >
              <Upload className="h-4 w-4" />
              {isImporting ? '保存中...' : 'ファイルを選択'}
            </button>
          </div>

          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={handleDownloadSample}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium text-[#6D28D9] transition-colors hover:bg-[#F4F1FA] whitespace-nowrap shrink-0"
            >
              <Download className="h-4 w-4" />
              サンプルJSON
            </button>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
              <p className="whitespace-pre-line leading-relaxed">{errorMessage}</p>
            </div>
          )}

          {successMessage && (
            <div
              role="status"
              className="mt-3 flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <p className="leading-relaxed">{successMessage}</p>
            </div>
          )}
        </div>
      </section>

      <footer className="mt-8 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-t border-[#EAE5F3] pt-4 text-xs text-[#6B5F82]">
        <a
          href={`${import.meta.env.BASE_URL}TERMS.txt`}
          target="_blank"
          rel="noopener noreferrer"
          className="transition-colors hover:text-[#6D28D9] hover:underline"
        >
          利用条件
        </a>
        <span aria-hidden="true">·</span>
        <a
          href={`${import.meta.env.BASE_URL}THIRD_PARTY_LICENSES.txt`}
          target="_blank"
          rel="noopener noreferrer"
          className="transition-colors hover:text-[#6D28D9] hover:underline"
        >
          第三者ライセンス
        </a>
      </footer>

      <ConfirmDialog
        open={deleteTargetSet !== null}
        title="問題集を削除しますか？"
        description={
          deleteTargetSet
            ? `「${deleteTargetSet.name}」と、関連するすべての学習履歴（通常学習・復習・途中終了）を削除します。元に戻せません。`
            : ''
        }
        confirmLabel="削除する"
        destructive
        onConfirm={() => {
          if (deleteTargetSet) {
            void onDeleteSet(deleteTargetSet.id);
          }
          setDeleteTargetSet(null);
        }}
        onCancel={() => setDeleteTargetSet(null)}
      />
    </main>
  );
};
