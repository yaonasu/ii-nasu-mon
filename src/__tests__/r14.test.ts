import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HomeScreen } from '../components/HomeScreen';
import { parseQuestionSetJson } from '../domain/questionSet';

function makeParsedSet(name: string, pairs: Array<[string, string]>) {
  const res = parseQuestionSetJson(
    JSON.stringify({
      問題集名称: name,
      問題集: pairs.map(([q, a]) => ({ 問題文: q, 回答: a })),
    })
  );
  if (!res.ok) throw new Error(res.error);
  return res.questionSet;
}

describe('R14: HomeScreen footer legal links', () => {
  it('renders subtle links to TERMS.txt and THIRD_PARTY_LICENSES.txt using BASE_URL at the bottom of HomeScreen', () => {
    const set = makeParsedSet('フッター確認問題集', [['Q1', 'A1']]);
    const html = renderToStaticMarkup(
      createElement(HomeScreen, {
        questionSets: [set],
        historyMetaBySetId: {},
        storageNotice: null,
        onDismissStorageNotice: () => {},
        onRetrySave: () => {},
        onReloadLatest: () => {},
        onImportSets: async () => ({ ok: true }),
        onDeleteSet: async () => {},
        onStartSet: () => {},
        onOpenHistory: () => {},
      })
    );

    const base = import.meta.env.BASE_URL;
    expect(html).toContain(`href="${base}TERMS.txt"`);
    expect(html).toContain('利用条件');
    expect(html).toContain(`href="${base}THIRD_PARTY_LICENSES.txt"`);
    expect(html).toContain('第三者ライセンス');

    // Links must appear after the question list and import section
    const importIdx = html.indexOf('サンプルJSON');
    const termsIdx = html.indexOf('TERMS.txt');
    const thirdPartyIdx = html.indexOf('THIRD_PARTY_LICENSES.txt');
    expect(importIdx).toBeGreaterThan(-1);
    expect(termsIdx).toBeGreaterThan(importIdx);
    expect(thirdPartyIdx).toBeGreaterThan(termsIdx);
  });
});
