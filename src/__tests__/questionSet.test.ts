import { describe, expect, it } from 'vitest';
import {
  buildSampleJsonTemplate,
  parseQuestionSetJson,
  shuffleQuestions,
} from '../domain/questionSet';

describe('parseQuestionSetJson', () => {
  it('parses valid JSON with exact Japanese schema keys', () => {
    const json = JSON.stringify({
      問題集名称: '英単語テスト',
      問題集: [
        { 問題文: 'apple', 回答: 'りんご' },
        { 問題文: 'book', 回答: '本' },
      ],
    });

    const result = parseQuestionSetJson(json);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.questionSet.name).toBe('英単語テスト');
      expect(result.questionSet.questions).toHaveLength(2);
      expect(result.questionSet.questions[0].questionText).toBe('apple');
      expect(result.questionSet.questions[0].answerText).toBe('りんご');
    }
  });

  it('accepts UTF-8 BOM prefixed JSON', () => {
    const json = `\uFEFF${buildSampleJsonTemplate()}`;
    const result = parseQuestionSetJson(json);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.questionSet.name).toBe('サンプル問題集');
      expect(result.questionSet.questions.length).toBeGreaterThan(0);
    }
  });

  it('rejects missing 問題集名称', () => {
    const json = JSON.stringify({
      問題集: [{ 問題文: 'Q1', 回答: 'A1' }],
    });
    const result = parseQuestionSetJson(json);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('問題集名称');
    }
  });

  it('rejects empty 問題集 array', () => {
    const json = JSON.stringify({
      問題集名称: '空の問題集',
      問題集: [],
    });
    const result = parseQuestionSetJson(json);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('問題集');
    }
  });

  it('rejects entries missing 問題文 or 回答 with item index', () => {
    const json = JSON.stringify({
      問題集名称: '不備テスト',
      問題集: [
        { 問題文: 'OK', 回答: 'OK' },
        { 問題文: '回答なし', 回答: '   ' },
      ],
    });
    const result = parseQuestionSetJson(json);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('2問目');
      expect(result.error).toContain('回答');
    }
  });

  it('rejects invalid JSON syntax', () => {
    const result = parseQuestionSetJson('{ broken json');
    expect(result.ok).toBe(false);
  });
});

describe('shuffleQuestions', () => {
  it('preserves all questions without mutating the original array', () => {
    const original = [
      { id: '1', questionText: 'q1', answerText: 'a1' },
      { id: '2', questionText: 'q2', answerText: 'a2' },
      { id: '3', questionText: 'q3', answerText: 'a3' },
    ];
    const shuffled = shuffleQuestions(original);
    expect(shuffled).toHaveLength(3);
    expect(shuffled.map((q) => q.id).sort()).toEqual(['1', '2', '3']);
    expect(original.map((q) => q.id)).toEqual(['1', '2', '3']);
  });
});
