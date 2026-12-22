import React from 'react';
import { AlertCircle, AlertTriangle, RefreshCw, X } from 'lucide-react';

interface StorageNoticeBannerProps {
  message: string;
  isConflict?: boolean;
  hasUnsavedChanges?: boolean;
  onReloadLatest?: () => void;
  onRetrySave?: () => void;
  onDismiss?: () => void;
}

export const StorageNoticeBanner: React.FC<StorageNoticeBannerProps> = ({
  message,
  isConflict = false,
  hasUnsavedChanges = false,
  onReloadLatest,
  onRetrySave,
  onDismiss,
}) => {
  return (
    <div
      role="alert"
      className={`rounded-2xl border px-4 py-3 text-sm ${
        isConflict
          ? 'border-amber-300 bg-amber-50 text-amber-950'
          : 'border-rose-200 bg-rose-50 text-rose-950'
      }`}
    >
      <div className="flex items-start gap-2.5">
        {isConflict ? (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        ) : (
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
        )}
        <div className="min-w-0 flex-1">
          <p className="whitespace-pre-line leading-relaxed">{message}</p>
          {hasUnsavedChanges && (
            <p className="mt-1 text-xs font-semibold opacity-90">
              未保存の変更があります（画面上の学習状態は保持されています）。
            </p>
          )}
          {(onReloadLatest || onRetrySave) && (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {isConflict && onReloadLatest && (
                <button
                  type="button"
                  onClick={onReloadLatest}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-amber-800 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  最新状態を読み込む
                </button>
              )}
              {!isConflict && onRetrySave && (
                <button
                  type="button"
                  onClick={onRetrySave}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-800 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  保存を再試行
                </button>
              )}
            </div>
          )}
        </div>
        {onDismiss && !hasUnsavedChanges && !isConflict && (
          <button
            type="button"
            onClick={onDismiss}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-rose-700 transition-colors hover:bg-rose-100"
            aria-label="通知を閉じる"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
};
