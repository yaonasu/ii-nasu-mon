export type AnswerResult = 'correct' | 'incorrect' | 'skipped';

export type StudyType = 'normal' | 'review';

export type StudyOutcome = 'completed' | 'interrupted';

export interface QuizQuestion {
  id: string;
  questionText: string;
  answerText: string;
}

export interface QuestionSet {
  id: string;
  name: string;
  questions: QuizQuestion[];
  importedAt: string;
  revision: number;
}

export interface StudyRecord {
  question: QuizQuestion;
  result: AnswerResult;
}

export interface StudyHistoryItem {
  questionId: string;
  result: AnswerResult;
}

export interface StudyHistory {
  id: string;
  setId: string;
  sessionId: string;
  rootSessionId: string;
  sourceSessionId: string | null;
  studyType: StudyType;
  outcome: StudyOutcome;
  startedAt: string;
  completedAt: string;
  totalCount: number;
  answeredCount: number;
  correctCount: number;
  incorrectCount: number;
  skippedCount: number;
  items: StudyHistoryItem[];
}

export interface ActiveSessionRecord {
  key: 'current';
  setId: string;
  sessionId: string;
  rootSessionId: string;
  sourceSessionId: string | null;
  studyType: StudyType;
  questionIds: string[];
  currentIndex: number;
  records: StudyHistoryItem[];
  startedAt: string;
  updatedAt: string;
  revision: number;
}

export interface StudySession {
  setId: string;
  setName: string;
  sessionId: string;
  rootSessionId: string;
  sourceSessionId: string | null;
  studyType: StudyType;
  queue: QuizQuestion[];
  currentIndex: number;
  records: StudyRecord[];
  startedAt: string;
  updatedAt: string;
}

export interface QuestionSetMeta {
  historyCount: number;
  latestHistory: StudyHistory | null;
}

export type SyncMessageType =
  | 'question_sets_changed'
  | 'active_session_changed'
  | 'history_changed';

export interface SyncMessage {
  type: SyncMessageType;
  setId?: string;
  revision?: number;
  timestamp: number;
}
