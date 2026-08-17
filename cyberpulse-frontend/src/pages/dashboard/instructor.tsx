import { Fragment, useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Users, Activity, BrainCircuit, ShieldAlert, CheckCircle2,
  GraduationCap, Github, Download, Search, AlertTriangle, BookOpen, Clock,
  Star, GitFork, AlertCircle, FolderGit2, Sparkles,
} from "lucide-react";
import { useRoleRoute } from "@/hooks/use-routes";
import { instructorApi, ApiError, type ApiInstructorOverview, type ApiStudentSummary, type ApiGithubRepo, type ApiSession, type ApiHintSummary } from "@/lib/api";
import { cn, JORDAN_TIME_ZONE } from "@/lib/utils";
import InstructorQuiz from "./instructor-quiz";

/* ── AI Detection Score badge ─────────────────────────────────────────────── */
function AiScore({ score }: { score: number }) {
  const cfg =
    score < 20 ? { label: "Clean",  color: "text-success    bg-success/10    border-success/20" } :
    score < 50 ? { label: "Low",    color: "text-secondary  bg-secondary/10  border-secondary/20" } :
    score < 75 ? { label: "Medium", color: "text-warning    bg-warning/10    border-warning/20" } :
                 { label: "High",   color: "text-destructive bg-destructive/10 border-destructive/20" };
  return (
    <div className={cn("inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border", cfg.color)}>
      <BrainCircuit size={12} />
      {cfg.label} · {Math.round(score)}%
    </div>
  );
}

function formatLastActive(iso: string | null): string {
  if (!iso) return "Never signed in";
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 15) return "Active now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/** Absolute local date + time for a session timestamp, e.g. "Aug 16, 3:45 PM". */
function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, {
    timeZone: JORDAN_TIME_ZONE,
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}

/** Duration between two ISO timestamps as "1h 24m" / "42m". null logout = still open. */
function formatSessionDuration(loginIso: string, logoutIso: string | null): string {
  if (!logoutIso) return "Active";
  const minutes = Math.max(0, Math.round((new Date(logoutIso).getTime() - new Date(loginIso).getTime()) / 60000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** Mirrors the level labels/colors students see in ai-mentor-chat.tsx, so an
 * instructor reading "Blocked" here means the same thing it meant to the
 * student when they hit it. */
const HINT_LEVEL_LABELS: Record<number, { label: string; color: string }> = {
  1: { label: "Concept", color: "text-secondary bg-secondary/10 border-secondary/20" },
  2: { label: "Hint", color: "text-warning bg-warning/10 border-warning/20" },
  3: { label: "Guided", color: "text-primary bg-primary/10 border-primary/20" },
  4: { label: "Blocked", color: "text-destructive bg-destructive/10 border-destructive/20" },
};

function HintLevelBadge({ level }: { level: number }) {
  const cfg = HINT_LEVEL_LABELS[level] ?? HINT_LEVEL_LABELS[1];
  return (
    <span className={cn("inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold border shrink-0", cfg.color)}>
      {cfg.label}
    </span>
  );
}

/* ── Expandable student detail panel ──────────────────────────────────────── */
function StudentDetailPanel({ student }: { student: ApiStudentSummary }) {
  // Real login/logout session history, fetched from the backend's
  // per-student session table (instructor-only route).
  const [sessions, setSessions] = useState<ApiSession[] | null>(null);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSessionsLoading(true);
    setSessionsError(null);
    instructorApi.studentSessions(student.id)
      .then((s) => { if (!cancelled) setSessions(s); })
      .catch((err) => {
        if (cancelled) return;
        setSessions(null);
        setSessionsError(err instanceof ApiError ? err.message : "Could not load this student's session history.");
      })
      .finally(() => { if (!cancelled) setSessionsLoading(false); });
    return () => { cancelled = true; };
  }, [student.id]);

  // Per (challenge, question) AI Mentor hint usage — instructor-only route,
  // shows exactly what this student got stuck on and how many hints it took.
  const [hints, setHints] = useState<ApiHintSummary[] | null>(null);
  const [hintsLoading, setHintsLoading] = useState(false);
  const [hintsError, setHintsError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setHintsLoading(true);
    setHintsError(null);
    instructorApi.studentHints(student.id)
      .then((h) => { if (!cancelled) setHints(h); })
      .catch((err) => {
        if (cancelled) return;
        setHints(null);
        setHintsError(err instanceof ApiError ? err.message : "Could not load this student's hint history.");
      })
      .finally(() => { if (!cancelled) setHintsLoading(false); });
    return () => { cancelled = true; };
  }, [student.id]);

  // Real GitHub repos — fetched from the backend, which calls the GitHub
  // API using *this student's* own connected account (never the
  // instructor's). No mock/placeholder repo data.
  const [repos, setRepos] = useState<ApiGithubRepo[] | null>(null);
  const [reposLoading, setReposLoading] = useState(false);
  const [reposError, setReposError] = useState<string | null>(null);

  useEffect(() => {
    if (!student.github_connected) {
      setRepos(null);
      setReposError(null);
      return;
    }
    let cancelled = false;
    setReposLoading(true);
    setReposError(null);
    instructorApi.studentGithubRepos(student.id)
      .then((r) => { if (!cancelled) setRepos(r); })
      .catch((err) => {
        if (cancelled) return;
        setRepos(null);
        setReposError(err instanceof ApiError ? err.message : "Could not load this student's GitHub repositories.");
      })
      .finally(() => { if (!cancelled) setReposLoading(false); });
    return () => { cancelled = true; };
  }, [student.id, student.github_connected]);

  return (
    <motion.tr initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <td colSpan={6} className="px-6 py-5 bg-background/60 border-b border-border/40">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 flex items-center gap-1.5">
              <Clock size={12} /> Activity
            </p>
            <div className="space-y-2">
              {[
                { label: "Last active",      value: formatLastActive(student.last_active) },
                { label: "Labs completed",   value: student.labs_completed.toString() },
                { label: "Quizzes taken",    value: student.quizzes_taken.toString() },
                { label: "AI hints used",    value: student.hints_used_total.toString() },
                { label: "Last login",       value: formatDateTime(student.last_login_at) },
                {
                  label: "Session status",
                  value: student.has_open_session ? "Active session" : "Signed out",
                  active: student.has_open_session,
                },
                ...(student.has_open_session
                  ? []
                  : [{ label: "Last logout", value: formatDateTime(student.last_logout_at) }]),
              ].map(({ label, value, active }) => (
                <div key={label} className="flex items-center justify-between text-sm bg-card rounded-lg px-3 py-2">
                  <span className="text-muted-foreground">{label}</span>
                  <span className={cn("font-semibold", active && "text-success flex items-center gap-1.5")}>
                    {active && (
                      <span className="relative flex h-2 w-2">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-success opacity-75" />
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-success" />
                      </span>
                    )}
                    {value}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 flex items-center gap-1.5">
              <Clock size={12} /> Session History
            </p>
            {sessionsLoading ? (
              <div className="text-xs bg-card rounded-lg px-3 py-2 text-muted-foreground">Loading session history…</div>
            ) : sessionsError ? (
              <div className="text-xs bg-card rounded-lg px-3 py-2 flex items-center gap-1.5 text-destructive">
                <AlertCircle size={12} className="shrink-0" /> {sessionsError}
              </div>
            ) : sessions && sessions.length === 0 ? (
              <div className="text-xs bg-card rounded-lg px-3 py-2 text-muted-foreground">No sessions recorded yet.</div>
            ) : sessions ? (
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                {sessions.map((s) => (
                  <div key={s.id} className="flex items-center justify-between text-xs bg-card rounded-lg px-3 py-2">
                    <span className="font-mono truncate">
                      {formatDateTime(s.login_at)} → {s.logout_at ? formatDateTime(s.logout_at) : "—"}
                    </span>
                    <span className={cn("font-semibold ml-2 shrink-0", !s.logout_at && "text-success")}>
                      {formatSessionDuration(s.login_at, s.logout_at)}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 flex items-center gap-1.5">
              <Sparkles size={12} /> AI Mentor Hints
            </p>
            {hintsLoading ? (
              <div className="text-xs bg-card rounded-lg px-3 py-2 text-muted-foreground">Loading hint history…</div>
            ) : hintsError ? (
              <div className="text-xs bg-card rounded-lg px-3 py-2 flex items-center gap-1.5 text-destructive">
                <AlertCircle size={12} className="shrink-0" /> {hintsError}
              </div>
            ) : hints && hints.length === 0 ? (
              <div className="text-xs bg-card rounded-lg px-3 py-2 text-muted-foreground">No mentor hints requested yet.</div>
            ) : hints ? (
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                {hints.map((h) => (
                  <div key={`${h.challenge_id}:${h.question_id ?? ""}`} className="text-xs bg-card rounded-lg px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono truncate" title={h.challenge_id}>
                        {h.challenge_id}{h.question_id ? ` · ${h.question_id}` : ""}
                      </span>
                      <HintLevelBadge level={h.max_hint_level} />
                    </div>
                    <div className="flex items-center justify-between mt-1 text-muted-foreground">
                      <span>{h.hints_used} hint{h.hints_used === 1 ? "" : "s"} used</span>
                      <span>{formatDateTime(h.last_asked_at)}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 flex items-center gap-1.5">
              <Github size={12} /> GitHub
            </p>
            {!student.github_connected ? (
              <p className="text-sm text-muted-foreground">Not connected</p>
            ) : (
              <div className="space-y-1.5">
                <div className="text-sm bg-card rounded-lg px-3 py-2 flex items-center justify-between">
                  <span className="text-muted-foreground">Username</span>
                  <a
                    href={`https://github.com/${student.github_username}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-primary hover:underline"
                  >
                    @{student.github_username}
                  </a>
                </div>

                {reposLoading ? (
                  <div className="text-xs bg-card rounded-lg px-3 py-2 text-muted-foreground">Loading repositories…</div>
                ) : reposError ? (
                  <div className="text-xs bg-card rounded-lg px-3 py-2 flex items-center gap-1.5 text-destructive">
                    <AlertCircle size={12} className="shrink-0" /> {reposError}
                  </div>
                ) : repos && repos.length === 0 ? (
                  <div className="text-xs bg-card rounded-lg px-3 py-2 flex items-center gap-1.5 text-muted-foreground">
                    <FolderGit2 size={12} className="shrink-0" /> No repositories to display.
                  </div>
                ) : repos ? (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                    {repos.slice(0, 4).map((r) => (
                      <a
                        key={r.full_name}
                        href={r.html_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block text-xs bg-card rounded-lg px-3 py-2 hover:bg-muted/60 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-primary truncate">{r.name}</span>
                          <span className="shrink-0 flex items-center gap-2 text-[10px] text-muted-foreground">
                            <span className="flex items-center gap-0.5"><Star size={10} /> {r.stargazers_count}</span>
                            <span className="flex items-center gap-0.5"><GitFork size={10} /> {r.forks_count}</span>
                          </span>
                        </div>
                      </a>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground/70 mt-4">
          AI Detection is a time-based heuristic (fast completions score higher) — a signal to review, not a verdict.
          Session and GitHub data above are both live.
        </p>
      </td>
    </motion.tr>
  );
}

/* ── Main component ────────────────────────────────────────────────────────── */
export default function InstructorDashboard() {
  const { user, isLoading, hasRole } = useRoleRoute("Instructor");
  const [tab,      setTab]        = useState<"students" | "quizzes">("students");
  const [expanded, setExpanded]   = useState<number | null>(null);
  const [search,   setSearch]     = useState("");

  const [overview, setOverview] = useState<ApiInstructorOverview | null>(null);
  const [students, setStudents] = useState<ApiStudentSummary[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  useEffect(() => {
    if (!user || !hasRole) return;
    let cancelled = false;
    setLoadingData(true);
    Promise.all([instructorApi.overview(), instructorApi.students()])
      .then(([ov, st]) => {
        if (cancelled) return;
        setOverview(ov);
        setStudents(st);
      })
      .finally(() => { if (!cancelled) setLoadingData(false); });
    return () => { cancelled = true; };
  }, [user, hasRole]);

  if (isLoading || !user || !hasRole) return null;

  const lastName = user.name.split(" ").pop() || user.name;
  const connectedCount = students.filter(s => s.github_connected).length;

  const filtered = students.filter(s =>
    s.name.toLowerCase().includes(search.toLowerCase()) ||
    s.email.toLowerCase().includes(search.toLowerCase())
  );

  const handleExportCSV = () => {
    // Any field containing a comma, quote, or newline (e.g. a name like
    // "Smith, Jr.") must be quoted and its quotes escaped, or it silently
    // shifts every later column in that row — Excel/Sheets won't warn you.
    const csvField = (value: string | number) => {
      const s = String(value);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = "Name,Email,Last Active,Labs Completed,Quizzes Taken,Avg Score,AI Detection,Integrity,GitHub\n";
    const rows = students.map(s =>
      [
        s.name,
        s.email,
        formatLastActive(s.last_active),
        s.labs_completed,
        s.quizzes_taken,
        `${s.avg_quiz_score}%`,
        `${s.avg_ai_detection}%`,
        s.flagged ? "Flagged" : "OK",
        s.github_connected ? s.github_username ?? "" : "Not connected",
      ].map(csvField).join(",")
    ).join("\n");
    const blob = new Blob([header + rows], { type: "text/csv" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a"); a.href = url; a.download = "cyberpulse-students.csv"; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="container mx-auto px-6 max-w-7xl">

      {/* Header */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="mb-10">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-10 h-10 rounded-xl bg-secondary/20 flex items-center justify-center border border-secondary/30">
            <GraduationCap className="text-secondary" size={20} />
          </div>
          <h1 className="text-3xl font-bold tracking-tight">Instructor Overview</h1>
        </div>
        <p className="text-muted-foreground text-lg">
          Welcome, <span className="font-medium text-foreground">Dr. {lastName}</span>
          {user.university && <><span className="opacity-40 mx-2">|</span><span>{user.university}</span></>}
        </p>
      </motion.div>

      {/* Stat cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-10">
        {[
          { icon: <Users className="text-primary" size={22} />,      bg: "bg-primary/10",     label: "Total Students",    value: loadingData ? "…" : overview?.total_students ?? 0, sub: "registered students" },
          { icon: <Activity className="text-success" size={22} />,   bg: "bg-success/10",     label: "Active Now",        value: loadingData ? "…" : overview?.active_now ?? 0,      sub: "in the last 15 min", pulse: !loadingData && !!overview?.active_now },
          { icon: <BrainCircuit className="text-secondary" size={22} />, bg: "bg-secondary/10", label: "Avg AI Detection", value: loadingData ? "…" : `${overview?.avg_ai_detection ?? 0}%`, sub: "across all submissions" },
          { icon: <ShieldAlert className="text-destructive" size={22} />, bg: "bg-destructive/10", label: "Integrity Flags", value: loadingData ? "…" : overview?.integrity_flags ?? 0, sub: "require review", alert: !loadingData && !!overview?.integrity_flags },
        ].map((s, i) => (
          <motion.div key={i} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 + i * 0.07 }}
            className="bg-card border border-border/50 rounded-2xl p-5 shadow-sm">
            <div className={cn("w-11 h-11 rounded-full flex items-center justify-center mb-3", s.bg)}>
              {s.icon}
            </div>
            <p className="text-xs text-muted-foreground font-medium mb-1">{s.label}</p>
            <div className="flex items-center gap-2">
              <p className={cn("text-3xl font-bold", s.alert && "text-destructive")}>{s.value}</p>
              {s.pulse && (
                <span className="relative flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-success opacity-75" />
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-success" />
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-1">{s.sub}</p>
          </motion.div>
        ))}
      </div>

      {/* Tab switcher */}
      <div className="flex items-center gap-2 mb-8 border-b border-border/50">
        <button onClick={() => setTab("students")}
          className={cn("flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors",
            tab === "students" ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
          <Users size={15} /> Students
        </button>
        <button onClick={() => setTab("quizzes")}
          className={cn("flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors",
            tab === "quizzes" ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
          <BookOpen size={15} /> Quiz Templates
        </button>
      </div>

      {tab === "quizzes" && <InstructorQuiz />}
      {tab === "students" && <>

      {/* GitHub summary strip */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.45 }}
        className="mb-8 p-4 rounded-2xl bg-card border border-border/50 flex flex-wrap items-center gap-6">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Github size={16} className="text-primary" /> GitHub
        </div>
        <div className="flex gap-6">
          <div><span className="text-2xl font-bold">{connectedCount}</span> <span className="text-sm text-muted-foreground">of {students.length} students connected</span></div>
        </div>
      </motion.div>

      {loadingData ? (
        <div className="py-20 text-center text-muted-foreground text-sm">Loading student data…</div>
      ) : students.length === 0 ? (
        <div className="py-20 text-center rounded-2xl border border-dashed border-border/60">
          <Users size={40} className="text-muted-foreground/40 mx-auto mb-4" />
          <p className="font-medium text-muted-foreground">No students yet</p>
          <p className="text-sm text-muted-foreground mt-1">Students will appear here once they register.</p>
        </div>
      ) : (
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5 }}>
        <div className="flex flex-col md:flex-row md:items-center justify-between mb-5 gap-4">
          <div>
            <h2 className="text-2xl font-bold mb-1">Student Activity & Integrity</h2>
            <p className="text-sm text-muted-foreground">Click any row to expand full details.</p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                value={search} onChange={e => setSearch(e.target.value)}
                placeholder="Search students…"
                className="pl-9 pr-4 py-2 rounded-xl bg-card border border-border/60 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40 w-48"
              />
            </div>
            <button onClick={handleExportCSV}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-primary/10 border border-primary/30 text-primary text-sm font-medium hover:bg-primary/20 transition-colors">
              <Download size={15} /> Export CSV
            </button>
          </div>
        </div>

        <div className="bg-card/40 border border-border/50 rounded-2xl overflow-hidden backdrop-blur-sm shadow-xl">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-card border-b border-border text-muted-foreground font-medium text-xs uppercase tracking-wider">
                <tr>
                  <th className="px-6 py-4">Student</th>
                  <th className="px-6 py-4">Last Active</th>
                  <th className="px-6 py-4 text-center">Labs / Quizzes</th>
                  <th className="px-6 py-4 text-center">Avg Score</th>
                  <th className="px-6 py-4 text-center">AI Detection</th>
                  <th className="px-6 py-4">Integrity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {filtered.map((student, idx) => (
                  <Fragment key={student.id}>
                    <motion.tr
                      initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.55 + idx * 0.04 }}
                      onClick={() => setExpanded(expanded === student.id ? null : student.id)}
                      className={cn(
                        "hover:bg-muted/30 transition-colors cursor-pointer",
                        expanded === student.id && "bg-muted/20"
                      )}>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-primary to-secondary flex items-center justify-center text-white text-xs font-bold shrink-0">
                            {student.name.split(" ").map(n => n[0]).join("").slice(0, 2)}
                          </div>
                          <div>
                            <div className="font-medium">{student.name}</div>
                            <div className="text-xs text-muted-foreground">{student.email}</div>
                          </div>
                        </div>
                      </td>

                      <td className="px-6 py-4 whitespace-nowrap">
                        {formatLastActive(student.last_active) === "Active now" ? (
                          <span className="text-success font-medium flex items-center gap-1 text-xs">
                            <span className="relative flex h-2 w-2">
                              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-success opacity-75" />
                              <span className="relative inline-flex rounded-full h-2 w-2 bg-success" />
                            </span>
                            Active now
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">{formatLastActive(student.last_active)}</span>
                        )}
                      </td>

                      <td className="px-6 py-4 text-center">
                        <span className="text-xs font-mono text-muted-foreground">{student.labs_completed} / {student.quizzes_taken}</span>
                      </td>

                      <td className="px-6 py-4 text-center">
                        <span className="text-xs font-semibold">{student.quizzes_taken > 0 ? `${student.avg_quiz_score}%` : "—"}</span>
                      </td>

                      <td className="px-6 py-4 text-center">
                        {student.quizzes_taken > 0 ? <AiScore score={student.avg_ai_detection} /> : <span className="text-xs text-muted-foreground">—</span>}
                      </td>

                      <td className="px-6 py-4">
                        {student.flagged ? (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-destructive/10 border border-destructive/20 text-destructive text-xs font-medium">
                            <AlertTriangle size={13} /> Review
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-success/10 border border-success/20 text-success text-xs font-medium">
                            <CheckCircle2 size={13} /> Normal
                          </div>
                        )}
                      </td>
                    </motion.tr>

                    <AnimatePresence>
                      {expanded === student.id && (
                        <StudentDetailPanel key={`detail-${student.id}`} student={student} />
                      )}
                    </AnimatePresence>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </motion.div>
      )}
      </>}
    </div>
  );
}
