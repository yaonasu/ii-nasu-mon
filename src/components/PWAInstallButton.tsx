import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#6D28D9] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#5B21B6] whitespace-nowrap shrink-0"
      >
        <Download className="h-3.5 w-3.5" />
        ホーム画面に追加
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E5E0EE] bg-white px-3 py-2 text-xs font-medium text-[#6D28D9] transition-colors hover:bg-[#F4F1FA] whitespace-nowrap shrink-0"
        >
          <Share className="h-3.5 w-3.5" />
          ホーム画面に追加
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-xl">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-[#1F1633]">
                  ホーム画面に追加する方法
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                  aria-label="閉じる"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <ol className="mt-4 space-y-2.5 text-sm leading-relaxed text-[#4A3F60]">
                <li>1. Safariの「共有」ボタンをタップします。</li>
                <li>2. メニューから「ホーム画面に追加」をタップします。</li>
                <li>3. 右上の「追加」を押すとアプリのように使えます。</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 min-h-[44px] w-full rounded-xl bg-[#6D28D9] py-2.5 text-sm font-semibold text-white hover:bg-[#5B21B6]"
              >
                わかりました
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
