/**
 * Central API client for the CyberPulse FastAPI backend.
 *
 * Base URL comes from VITE_API_URL (set this in a .env file at the project
 * root, e.g. VITE_API_URL=http://localhost:8000 for local dev, or your
 * deployed backend URL in production). Falls back to same-origin ("") so it
 * still works if you proxy /api through Vite or serve both from one origin.
 */
// Keep the base URL safe for concatenation with API paths. This also lets
// local development work with either "http://localhost:8000" or a value
// that accidentally includes a trailing slash.
const API_BASE_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");

const TOKEN_KEY = "cyberpulse_token";

export function getToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  sessionStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "ApiError";
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  auth?: boolean; // attach Authorization header (default true)
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, auth = true } = options;

  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth) {
    const token = getToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 204) return undefined as T;

  let data: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      // non-JSON response body — leave data as null
    }
  }

  if (!res.ok) {
    const detail =
      (data as { detail?: string } | null)?.detail || `Request failed with status ${res.status}`;
    throw new ApiError(res.status, detail);
  }

  return data as T;
}

// ── Auth ─────────────────────────────────────────────────────────────────

export interface ApiUser {
  id: number;
  name: string;
  email: string;
  role: "Student" | "Instructor";
  university?: string | null;
  study_plan?: string | null;
  major?: string | null;
  github_connected: boolean;
  github_username?: string | null;
  onboarding_completed: boolean;
  picture?: string | null;
  provider?: string | null;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: ApiUser;
}

// Returned by /register since it no longer logs the user in directly — the
// account stays unverified until the emailed link is clicked, and /login
// will 403 until then (see authApi.login / AuthContext.register below).
export interface RegisterResponse {
  message: string;
  email: string;
}

export const authApi = {
  register: (payload: { name: string; email: string; password: string; role: string }) =>
    request<RegisterResponse>("/api/auth/register", { method: "POST", body: payload, auth: false }),

  login: (payload: { email: string; password: string }) =>
    request<AuthResponse>("/api/auth/login", { method: "POST", body: payload, auth: false }),

  // Re-sends the verification email. Always resolves with the same generic
  // message regardless of whether the account exists/is already verified
  // (the backend deliberately doesn't leak that) — callers should just show
  // the message, not branch on it.
  resendVerification: (email: string) =>
    request<{ message: string }>("/api/auth/resend-verification", {
      method: "POST",
      body: { email },
      auth: false,
    }),

  me: () => request<ApiUser>("/api/auth/me"),

  updateMe: (updates: Partial<ApiUser>) =>
    request<ApiUser>("/api/auth/me", { method: "PATCH", body: updates }),

  // The caller's own login/logout history — see instructorApi.studentSessions
  // for the instructor-only equivalent scoped to a specific student.
  mySessions: () => request<ApiSession[]>("/api/auth/me/sessions"),

  logout: () => request<{ success: boolean }>("/api/auth/logout", { method: "POST" }),

  googleLoginUrl: () => `${API_BASE_URL}/api/auth/google`,
  // returnTo controls which frontend route the user lands back on after
  // the GitHub redirect round-trip — the backend only allows a small
  // fixed set of paths here (see _GITHUB_RETURN_PATHS in routers/auth.py).
  githubConnectUrl: (token: string, returnTo: "/onboarding/github" | "/dashboard" = "/onboarding/github") =>
    `${API_BASE_URL}/api/auth/github?token=${encodeURIComponent(token)}&return_to=${encodeURIComponent(returnTo)}`,
};

// ── Quizzes ──────────────────────────────────────────────────────────────

export interface ApiQuizQuestion {
  id: string;
  text: string;
  type: "mcq" | "truefalse";
  options: string[];
  correctAnswer: number;
  points: number;
}

export interface ApiQuiz {
  id: string;
  title: string;
  description?: string | null;
  created_by: string;
  created_at: string;
  published: boolean;
  time_limit: number | null;
  questions: ApiQuizQuestion[];
}

export interface ApiSubmission {
  id: string;
  quiz_id: string;
  student_id: string;
  student_name?: string | null;
  student_email?: string | null;
  answers: (number | null)[];
  submitted_at: string;
  score: number;
  total_points: number;
  time_spent_seconds: number;
  ai_detection_score: number;
  // Seconds spent on each question, same order as the quiz's `questions`.
  // -1 at an index means no timing data for that question (excluded from
  // any average — never treat as 0 seconds).
  question_times: number[];
}

export interface ApiQuestionTimeStat {
  question_id: string;
  question_text: string;
  avg_seconds: number | null;
  attempt_count: number;
}

export const quizApi = {
  list: (publishedOnly = false) =>
    request<ApiQuiz[]>(`/api/quizzes${publishedOnly ? "?published_only=true" : ""}`),

  save: (quiz: {
    id: string;
    title: string;
    description?: string;
    published: boolean;
    time_limit: number | null;
    questions: ApiQuizQuestion[];
  }) => request<ApiQuiz>("/api/quizzes", { method: "POST", body: quiz }),

  remove: (quizId: string) => request<void>(`/api/quizzes/${quizId}`, { method: "DELETE" }),

  submit: (
    quizId: string,
    payload: { answers: (number | null)[]; time_spent_seconds: number; question_times?: number[] }
  ) => request<ApiSubmission>(`/api/quizzes/${quizId}/submit`, { method: "POST", body: payload }),

  submissionsForQuiz: (quizId: string) =>
    request<ApiSubmission[]>(`/api/quizzes/${quizId}/submissions`),

  mySubmission: (quizId: string) =>
    request<ApiSubmission | null>(`/api/quizzes/${quizId}/my-submission`),

  // Instructor-only server-side average per question (excludes -1/"no data"
  // entries) — never computed client-side from raw submissions.
  questionStats: (quizId: string) =>
    request<ApiQuestionTimeStat[]>(`/api/quizzes/${quizId}/question-stats`),
};

// ── Lab progress ─────────────────────────────────────────────────────────

export interface ApiProgress {
  lab_id: string;
  status: "Not Started" | "In Progress" | "Completed";
  answered_task_ids: string[];
  earned_points: number;
  completed_at: string | null;
}

export interface ApiDashboardStats {
  labs_completed: number;
  labs_in_progress: number;
  total_points: number;
  quizzes_taken: number;
  average_quiz_score: number;
}

export const progressApi = {
  list: () => request<ApiProgress[]>("/api/progress"),

  upsert: (
    labId: string,
    payload: {
      status: string;
      answered_task_ids: string[];
      earned_points: number;
      completed_at?: string | null;
    }
  ) => request<ApiProgress>(`/api/progress/${labId}`, { method: "PUT", body: payload }),

  dashboard: () => request<ApiDashboardStats>("/api/dashboard"),
};

// ── AI Mentor ────────────────────────────────────────────────────────────
// Streams via Server-Sent Events, so it doesn't go through the generic
// `request()` helper above — kept separate since callers need the stream.

export interface MentorContext {
  challengeTitle?: string;
  challengeCategory?: string;
  difficulty?: string;
  // Identifies *what* the student is stuck on, so the backend can persist
  // hint escalation per (challenge, question) instead of trusting the
  // client-side `hintsUsed` counter alone — see hint_logs / instructorApi
  // .studentHints(). challengeId should always be sent now; questionId is
  // only meaningful when the mentor is opened for one specific question
  // rather than a whole lab.
  challengeId?: string;
  questionId?: string;
}

export async function askMentor(
  question: string,
  hintsUsed: number,
  context: MentorContext,
  onChunk: (content: string, done: boolean, responseLevel?: number) => void,
  signal?: AbortSignal
): Promise<void> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = getToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(`${API_BASE_URL}/api/mentor/ask`, {
    method: "POST",
    headers,
    body: JSON.stringify({ question, hintsUsed, ...context }),
    signal,
  });
  if (!res.ok || !res.body) {
    let detail = "Mentor request failed";
    try {
      const data = await res.json();
      detail = data?.detail || detail;
    } catch {
      // non-JSON error body — keep the generic message
    }
    throw new ApiError(res.status, detail);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      const line = part.trim();
      if (!line.startsWith("data:")) continue;
      const jsonStr = line.slice(5).trim();
      try {
        const chunk = JSON.parse(jsonStr);
        onChunk(chunk.content ?? "", !!chunk.done, chunk.responseLevel);
      } catch {
        // ignore malformed chunk
      }
    }
  }
}

// ── Instructor analytics ───────────────────────────────────────────────
// Real data computed server-side from actual students/submissions/progress
// rows (see /api/instructor/* in the backend). No mock data involved.

export interface ApiInstructorOverview {
  total_students: number;
  active_now: number;
  avg_ai_detection: number;
  integrity_flags: number;
}

export interface ApiStudentSummary {
  id: number;
  name: string;
  email: string;
  github_connected: boolean;
  github_username: string | null;
  labs_completed: number;
  quizzes_taken: number;
  avg_quiz_score: number;
  avg_ai_detection: number;
  flagged: boolean;
  last_active: string | null;
  last_login_at: string | null;
  // null = never logged out yet in this session OR no session recorded —
  // has_open_session below tells you which.
  last_logout_at: string | null;
  has_open_session: boolean;
  // Total AI Mentor hints this student has consumed, across every
  // challenge/question. Per-challenge breakdown is instructorApi.studentHints().
  hints_used_total: number;
}

export interface ApiSession {
  id: number;
  login_at: string;
  logout_at: string | null;
  provider: string;
}

export interface ApiHintSummary {
  challenge_id: string;
  question_id: string | null;
  hints_used: number;
  max_hint_level: number;
  first_asked_at: string;
  last_asked_at: string;
}

export const instructorApi = {
  overview: () => request<ApiInstructorOverview>("/api/instructor/overview"),
  students: () => request<ApiStudentSummary[]>("/api/instructor/students"),
  studentGithubRepos: (studentId: number) =>
    request<ApiGithubRepo[]>(`/api/instructor/students/${studentId}/github/repos`),
  // Real login/logout history for one student — instructor-only on the
  // backend (require_instructor). Replaces the old mock session data.
  studentSessions: (studentId: number) =>
    request<ApiSession[]>(`/api/instructor/students/${studentId}/sessions`),
  // Per (challenge, question) AI Mentor hint usage, most-stuck first —
  // instructor-only. Lets an instructor see exactly what a student got
  // stuck on and how many hints it took.
  studentHints: (studentId: number) =>
    request<ApiHintSummary[]>(`/api/instructor/students/${studentId}/hints`),
};

// ── GitHub Portfolio ────────────────────────────────────────────────────
// Real data only, fetched live from the GitHub API by the backend using the
// connected user's own OAuth token. No mock/placeholder data anywhere here.

export interface ApiGithubStatus {
  connected: boolean;
  username?: string | null;
  avatar_url?: string | null;
  html_url?: string | null;
}

export interface ApiGithubRepo {
  name: string;
  full_name: string;
  description?: string | null;
  html_url: string;
  language?: string | null;
  stargazers_count: number;
  forks_count: number;
  open_issues_count: number;
  default_branch: string;
  private: boolean;
  fork: boolean;
  archived: boolean;
  updated_at?: string | null;
  pushed_at?: string | null;
  created_at?: string | null;
}

export interface ApiGithubCommit {
  sha: string;
  message: string;
  author?: string | null;
  date?: string | null;
  url: string;
}

export interface ApiGithubContributor {
  login: string;
  avatar_url?: string | null;
  contributions: number;
  html_url?: string | null;
}

export interface ApiGithubRepoActivity {
  commits: ApiGithubCommit[];
  contributors: ApiGithubContributor[];
  contributors_pending: boolean;
}

export const githubApi = {
  status: () => request<ApiGithubStatus>("/api/github/status"),
  repos: () => request<ApiGithubRepo[]>("/api/github/repos"),
  repoActivity: (owner: string, repo: string) =>
    request<ApiGithubRepoActivity>(`/api/github/repos/${owner}/${repo}/activity`),
  disconnect: () => request<ApiUser>("/api/github/disconnect", { method: "POST" }),
};
