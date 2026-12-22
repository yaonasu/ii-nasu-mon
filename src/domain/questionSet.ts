import type { QuestionSet, QuizQuestion } from './types';

export const LEGACY_STORAGE_KEY = 'nasumon_generic_question_sets_v1';

export interface ParseSuccess {
  ok: true;
  questionSet: QuestionSet;
}

export interface ParseFailure {
  ok: false;
  error: string;
}

export type ParseResult = ParseSuccess | ParseFailure;

export function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function parseQuestionSetJson(rawJson: string): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson.replace(/^\uFEFF/, ''));
  } catch {
    return {
      ok: false,
      error: 'JSONの形式が正しくありません。カンマや括弧の記述を確認してください。',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      error: 'JSONのルートはオブジェクト形式（{ "問題集名称": ..., "問題集": [...] }）にしてください。',
    };
  }

  const record = parsed as Record<string, unknown>;
  const rawName = record['問題集名称'];
  if (typeof rawName !== 'string' || rawName.trim().length === 0) {
    return {
      ok: false,
      error: '「問題集名称」が指定されていないか、空欄です。',
    };
  }

  const rawQuestions = record['問題集'];
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    return {
      ok: false,
      error: '「問題集」には1問以上の問題配列を指定してください。',
    };
  }

  const questions: QuizQuestion[] = [];
  for (let i = 0; i < rawQuestions.length; i++) {
    const item = rawQuestions[i];
    const label = `${i + 1}問目`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return {
        ok: false,
        error: `${label}のデータ形式が正しくありません。「問題文」と「回答」を持つオブジェクトにしてください。`,
      };
    }

    const entry = item as Record<string, unknown>;
    const rawQuestionText = entry['問題文'];
    const rawAnswerText = entry['回答'];

    if (typeof rawQuestionText !== 'string' || rawQuestionText.trim().length === 0) {
      return {
        ok: false,
        error: `${label}の「問題文」が指定されていないか、空欄です。`,
      };
    }

    if (typeof rawAnswerText !== 'string' || rawAnswerText.trim().length === 0) {
      return {
        ok: false,
        error: `${label}の「回答」が指定されていないか、空欄です。`,
      };
    }

    questions.push({
      id: generateId(`q-${i + 1}`),
      questionText: rawQuestionText.trim(),
      answerText: rawAnswerText.trim(),
    });
  }

  return {
    ok: true,
    questionSet: {
      id: generateId('set'),
      name: rawName.trim(),
      questions,
      importedAt: new Date().toISOString(),
      revision: 1,
    },
  };
}

export function exportQuestionSetJson(set: QuestionSet): string {
  return JSON.stringify(
    {
      問題集名称: set.name,
      問題集: set.questions.map((q) => ({
        問題文: q.questionText,
        回答: q.answerText,
      })),
    },
    null,
    2
  );
}

export function sanitizeExportFileName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_')
    .replace(/\s+/g, ' ');
  return `${cleaned || 'questions'}.json`;
}

export function shuffleQuestions(questions: QuizQuestion[]): QuizQuestion[] {
  const copy = [...questions];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function buildSampleJsonTemplate(): string {
  return JSON.stringify(
    {
      問題集名称: 'サンプル問題集',
      問題集: [
        {
          問題文: '日本の首都はどこですか。',
          回答: '東京',
        },
        {
          問題文: '世界で一番面積が大きい国はどこですか。',
          回答: 'ロシア',
        },
        {
          問題文: '水の化学式を答えなさい。',
          回答: 'H2O',
        },
      ],
    },
    null,
    2
  );
}
