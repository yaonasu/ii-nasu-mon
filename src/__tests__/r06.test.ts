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

describe('R06: HomeScreen main visual placement', () => {
  it('removes the heading and divider and renders the centered decorative hero image above the question list', () => {
    const set = makeParsedSet('メイン画像テスト', [['Q1', 'A1']]);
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

    // Heading, dangling aria-labelledby, and divider line are removed
    expect(html).not.toContain('id="sets-heading"');
    expect(html).not.toContain('aria-labelledby="sets-heading"');
    expect(html).not.toContain('<h1');
    expect(html).not.toContain('border-b border-[#1F1633]/80');

    // Decorative image is centered, aspect-ratio preserving, non-overflowing, and uses BASE_URL
    expect(html).toContain(`src="${import.meta.env.BASE_URL}assets/aistudio/image_49c0ae57.png"`);
    expect(html).toContain('alt=""');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('width="804"');
    expect(html).toContain('height="451"');
    expect(html).toContain('mx-auto');
    expect(html).toContain('h-auto');
    expect(html).toContain('w-full');
    expect(html).toContain('max-w-full');
    expect(html).toContain('object-contain');

    // Question set list appears after the hero image and remains interactive
    const imgIndex = html.indexOf('image_49c0ae57.png');
    const listIndex = html.indexOf('メイン画像テスト');
    expect(imgIndex).toBeGreaterThan(-1);
    expect(listIndex).toBeGreaterThan(imgIndex);
    expect(html).toContain('はじめる');
  });
});
