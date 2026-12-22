import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildGoogleSearchUrl,
  GOOGLE_SEARCH_WINDOW_NAME,
  openGoogleSearch,
  StudyScreen,
} from '../components/StudyScreen';
import type { StudySession } from '../domain/types';

function makeSession(questionText: string, currentIndex = 1): StudySession {
  const q1 = { id: 'q-1', questionText: '前の問題', answerText: '前の回答' };
  const q2 = { id: 'q-2', questionText, answerText: '秘密の回答' };
  return {
    setId: 'set-1',
    setName: '検索テスト',
    sessionId: 'sess-1',
    rootSessionId: 'sess-1',
    sourceSessionId: null,
    studyType: 'normal',
    queue: [q1, q2],
    currentIndex,
    records: currentIndex > 0 ? [{ question: q1, result: 'correct' }] : [],
    startedAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
  };
}

describe('R20: Google search button on StudyScreen', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders 「Googleで検索」 above both 「タップして回答を表示」 and 「1つ前の問題に戻る」', () => {
    const html = renderToStaticMarkup(
      createElement(StudyScreen, {
        session: makeSession('日本の首都はどこですか。', 1),
        onAnswer: () => {},
        onUndo: () => {},
        onExit: () => {},
      })
    );

    const searchIdx = html.indexOf('Googleで検索');
    const answerBtnIdx = html.indexOf('タップして回答を表示');
    const undoBtnIdx = html.indexOf('1つ前の問題に戻る');

    expect(searchIdx).toBeGreaterThan(-1);
    expect(answerBtnIdx).toBeGreaterThan(searchIdx);
    expect(undoBtnIdx).toBeGreaterThan(searchIdx);
  });

  it('encodes Japanese text, spaces, newlines, and special symbols verbatim without appending the answer', () => {
    const questionText = 'Q&A テスト: C++ / 100% とは？\n改行あり #1 + 2 = 3';
    const url = buildGoogleSearchUrl(questionText);

    expect(url).toBe(
      `https://www.google.com/search?q=${encodeURIComponent(questionText)}`
    );
    expect(url).not.toContain('秘密の回答');
    expect(url).toContain('%26');
    expect(url).toContain('%20');
    expect(url).toContain('%2B');
    expect(url).toContain('%23');
    expect(url).toContain('%25');
    expect(url).toContain('%0A');
  });

  it('uses window.open with fixed window name nasumon_google_search (never _blank) and focuses reused tab', () => {
    const focus = vi.fn();
    const open = vi.fn(() => ({ focus }));
    vi.stubGlobal('window', { open });

    openGoogleSearch('最初の問題');
    openGoogleSearch('2問目の問題');

    expect(GOOGLE_SEARCH_WINDOW_NAME).toBe('nasumon_google_search');
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenNthCalledWith(
      1,
      `https://www.google.com/search?q=${encodeURIComponent('最初の問題')}`,
      'nasumon_google_search'
    );
    expect(open).toHaveBeenNthCalledWith(
      2,
      `https://www.google.com/search?q=${encodeURIComponent('2問目の問題')}`,
      'nasumon_google_search'
    );
    expect(focus).toHaveBeenCalledTimes(2);
  });

  it('handles blocked popup (window.open returning null) without throwing', () => {
    const open = vi.fn(() => null);
    vi.stubGlobal('window', { open });

    expect(() => openGoogleSearch('ポップアップブロック確認')).not.toThrow();
    expect(open).toHaveBeenCalledWith(
      `https://www.google.com/search?q=${encodeURIComponent('ポップアップブロック確認')}`,
      'nasumon_google_search'
    );
  });
});
