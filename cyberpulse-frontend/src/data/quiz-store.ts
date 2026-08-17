import { quizApi, type ApiQuiz, type ApiSubmission } from "@/lib/api";

export type QuestionType = "mcq" | "truefalse";

export interface QuizQuestion {
  id: string;
  text: string;
  type: QuestionType;
  options: string[];        // MCQ: 4 options | T/F: ["True","False"]
  correctAnswer: number;    // index of correct option
  points: number;
}

export interface Quiz {
  id: string;
  title: string;
  description: string;
  createdBy: string;        // instructor email
  createdAt: string;
  published: boolean;
  timeLimit: number | null; // minutes, null = no limit
  questions: QuizQuestion[];
}

export interface QuizSubmission {
  id: string;
  quizId: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  answers: (number | null)[];   // selected option index per question
  submittedAt: string;
  score: number;
  totalPoints: number;
  timeSpentSeconds: number;
  aiDetectionScore: number;     // 0-100
  // Seconds spent on each question, same order as quiz.questions.
  // -1 at an index = no timing data for that question (excluded from any
  // average — never treat as 0 seconds).
  questionTimes: number[];
}

export interface QuestionTimeStat {
  questionId: string;
  questionText: string;
  avgSeconds: number | null;
  attemptCount: number;
}

// ── Mappers: backend (snake_case) <-> frontend (camelCase) shapes ─────────

function apiQuizToQuiz(q: ApiQuiz): Quiz {
  return {
    id: q.id,
    title: q.title,
    description: q.description ?? "",
    createdBy: q.created_by,
    createdAt: q.created_at,
    published: q.published,
    timeLimit: q.time_limit,
    questions: q.questions.map((qq) => ({ ...qq })),
  };
}

function quizToApiPayload(quiz: Quiz) {
  return {
    id: quiz.id,
    title: quiz.title,
    description: quiz.description,
    published: quiz.published,
    time_limit: quiz.timeLimit,
    questions: quiz.questions,
  };
}

function apiSubToSub(s: ApiSubmission): QuizSubmission {
  return {
    id: s.id,
    quizId: s.quiz_id,
    studentId: s.student_id,
    studentName: s.student_name ?? "",
    studentEmail: s.student_email ?? "",
    answers: s.answers,
    submittedAt: s.submitted_at,
    score: s.score,
    totalPoints: s.total_points,
    timeSpentSeconds: s.time_spent_seconds,
    aiDetectionScore: s.ai_detection_score,
    questionTimes: s.question_times ?? [],
  };
}

// ── QUIZZES ─────────────────────────────────────────────────────────────

export async function getQuizzes(): Promise<Quiz[]> {
  const list = await quizApi.list(false);
  return list.map(apiQuizToQuiz);
}

export async function getPublishedQuizzes(): Promise<Quiz[]> {
  const list = await quizApi.list(true);
  return list.map(apiQuizToQuiz);
}

export async function saveQuiz(quiz: Quiz): Promise<Quiz> {
  const saved = await quizApi.save(quizToApiPayload(quiz));
  return apiQuizToQuiz(saved);
}

export async function deleteQuiz(quizId: string): Promise<void> {
  await quizApi.remove(quizId);
}

// ── SUBMISSIONS ─────────────────────────────────────────────────────────

export async function getSubmissionsForQuiz(quizId: string): Promise<QuizSubmission[]> {
  const subs = await quizApi.submissionsForQuiz(quizId);
  return subs.map(apiSubToSub);
}

/** Instructor-only. Server-computed average time per question (excludes
 * students/attempts with no timing data for that question). */
export async function getQuestionStats(quizId: string): Promise<QuestionTimeStat[]> {
  const stats = await quizApi.questionStats(quizId);
  return stats.map((s) => ({
    questionId: s.question_id,
    questionText: s.question_text,
    avgSeconds: s.avg_seconds,
    attemptCount: s.attempt_count,
  }));
}

/** Returns the current user's own submission for this quiz, or null. */
export async function getStudentSubmission(quizId: string): Promise<QuizSubmission | null> {
  const s = await quizApi.mySubmission(quizId);
  return s ? apiSubToSub(s) : null;
}

/**
 * Submits answers for the current (logged-in) student.
 * NOTE: the score is always recomputed server-side from the stored correct
 * answers — the backend never trusts a score sent from the client.
 */
export async function submitQuiz(
  quizId: string,
  answers: (number | null)[],
  timeSpentSeconds: number,
  questionTimes?: number[]
): Promise<QuizSubmission> {
  const s = await quizApi.submit(quizId, {
    answers,
    time_spent_seconds: timeSpentSeconds,
    question_times: questionTimes,
  });
  return apiSubToSub(s);
}

// ── HELPERS ─────────────────────────────────────────────────────────────

export function newId(): string {
  return Math.random().toString(36).slice(2, 11);
}

/**
 * Client-side estimate of AI-usage likelihood based on time spent per
 * question. Shown to the student as a heads-up only — the backend does NOT
 * currently persist or trust this value (it always stores 0 for
 * ai_detection_score). Real detection would need to run server-side.
 */
export function calcAiDetection(quiz: Quiz, timeSpentSeconds: number): number {
  const expected = quiz.questions.reduce((s, q) => s + (q.type === "mcq" ? 60 : 20), 0);
  if (timeSpentSeconds <= 0 || expected <= 0) return 0;
  const ratio = timeSpentSeconds / expected;
  if (ratio >= 0.8) return Math.round(Math.random() * 10);       // normal speed → clean
  if (ratio >= 0.5) return Math.round(20 + Math.random() * 20);  // a bit fast → low
  if (ratio >= 0.3) return Math.round(50 + Math.random() * 25);  // fast → medium
  return Math.round(75 + Math.random() * 25);                     // very fast → high
}
