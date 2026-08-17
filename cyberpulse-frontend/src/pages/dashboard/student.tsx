import { useState, useMemo, useEffect, useCallback } from "react";
import { useLocation } from "wouter";
import { motion } from "framer-motion";
import {
  Trophy, TrendingUp, AlertTriangle, ShieldCheck,
  Clock, Terminal, BrainCircuit, Sparkles, ChevronDown, ChevronUp,
  MessageSquare, ChevronRight, GitBranch, CheckCircle2, Search,
  Star, GitFork, RefreshCw, AlertCircle, FolderGit2, History,
  LogIn, LogOut, KeyRound,
} from "lucide-react";
import { SiGithub, SiGoogle } from "react-icons/si";
import { useAuth } from "@/context/auth";
import { labs, categories, type Lab } from "@/data/labs";
import { getAllProgress, getProgressPercent, getMaxScore, type ProgressMap } from "@/lib/labStore";
import { cn, JORDAN_TIME_ZONE } from "@/lib/utils";
import { LabCard } from "@/components/LabCard";
import StudentQuiz from "./student-quiz";
import AiMentorChat from "@/components/ai-mentor-chat";
import { authApi, getToken, githubApi, ApiError, type ApiGithubRepo, type ApiSession } from "@/lib/api";
import { Skeleton } from "@/components/ui/skeleton";

// Session durations are computed client-side from login_at/logout_at
// (the backend intentionally doesn't precompute this — see SessionOut in
// schemas.py) — an open session (logout_at === null) has no duration yet.
function formatDuration(loginAt: string, logoutAt: string | null): string {
  if (!logoutAt) return "Active now";
  const ms = new Date(logoutAt).getTime() - new Date(loginAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const mins = Math.round(ms / 60000);
  if (mins < 1) return "<1m";
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${hours}h ${rem}m` : `${hours}h`;
}

function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    timeZone: JORDAN_TIME_ZONE,
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}

function ProviderIcon({ provider }: { provider: string }) {
  if (provider === "google") return <SiGoogle size={12} className="text-muted-foreground" />;
  return <KeyRound size={12} className="text-muted-foreground" />;
}

function timeAgo(iso?: string | null): string {
  if (!iso) return "";
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

function AiScoreBadge({ score }: { score: number }) {
  const color =
    score === 0 ? "text-success bg-success/10 border-success/20" :
    score < 30  ? "text-secondary bg-secondary/10 border-secondary/20" :
    score < 60  ? "text-warning bg-warning/10 border-warning/20" :
                  "text-destructive bg-destructive/10 border-destructive/20";
  const label =
    score === 0 ? "Clean" :
    score < 30  ? "Low" :
    score < 60  ? "Medium" : "High";
  return (
    <span className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border", color)}>
      <BrainCircuit size={11} /> AI Risk: {label} ({score}%)
    </span>
  );
}

export default function StudentDashboard() {
  const { user, refreshUser } = useAuth();
  const [, navigate] = useLocation();
  const [tab, setTab] = useState<"labs" | "quizzes">("labs");
  const [expandedHints, setExpandedHints] = useState<string | null>(null);

  // Search + category filter state
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState("All");

  // AI Mentor state
  const [mentorOpen, setMentorOpen] = useState(false);
  const [activeMentorChallenge, setActiveMentorChallenge] = useState<{
    id: string; title: string; category: string; difficulty: string;
  } | null>(null);
  const [hintCounts, setHintCounts] = useState<Record<string, number>>(() => {
    try {
      const stored = localStorage.getItem("cp_hint_counts");
      return stored ? JSON.parse(stored) : {};
    } catch { return {}; }
  });

  // GitHub Portfolio — real data fetched from the backend, which in turn
  // calls the live GitHub API using the connected account's OAuth token.
  const [connectingGithub, setConnectingGithub] = useState(false);
  const [githubRepos, setGithubRepos] = useState<ApiGithubRepo[] | null>(null);
  const [githubReposLoading, setGithubReposLoading] = useState(false);
  const [githubReposError, setGithubReposError] = useState<string | null>(null);
  const [disconnectingGithub, setDisconnectingGithub] = useState(false);
  const [disconnectGithubError, setDisconnectGithubError] = useState<string | null>(null);

  // Lab progress — fetched from the backend (per-student, persisted server-side)
  const [progressMap, setProgressMap] = useState<ProgressMap>({});
  const [progressLoading, setProgressLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setProgressLoading(true);
    getAllProgress()
      .then((map) => { if (!cancelled) setProgressMap(map); })
      .finally(() => { if (!cancelled) setProgressLoading(false); });
    return () => { cancelled = true; };
  }, []);

  // My session history — the student's own login/logout log, via the
  // self-service GET /api/auth/me/sessions (instructor-only
  // /api/instructor/students/{id}/sessions is a separate endpoint for
  // viewing someone ELSE's history — this is the caller's own).
  const [sessions, setSessions] = useState<ApiSession[] | null>(null);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSessionsLoading(true);
    authApi
      .mySessions()
      .then((rows) => { if (!cancelled) setSessions(rows); })
      .catch((err) => {
        if (cancelled) return;
        setSessionsError(err instanceof ApiError ? err.message : "Could not load your session history.");
      })
      .finally(() => { if (!cancelled) setSessionsLoading(false); });
    return () => { cancelled = true; };
  }, []);

  if (!user) return null;

  const labsWithProgress = useMemo(() => {
    return labs.map((lab) => {
      const p = progressMap[lab.id];
      const status = p?.status ?? "Not Started";
      const earnedPoints = p?.earnedPoints ?? 0;
      const progressPercent = p ? getProgressPercent(lab, p) : 0;
      return { lab, status, earnedPoints, progressPercent };
    });
  }, [progressMap]);

  // Dynamic statistics — all computed from actual progress state
  const totalScore = labsWithProgress.reduce((s, l) => s + l.earnedPoints, 0);
  const completed = labsWithProgress.filter((l) => l.status === "Completed").length;
  const inProgress = labsWithProgress.filter((l) => l.status === "In Progress").length;
  const notStarted = labsWithProgress.filter((l) => l.status === "Not Started").length;

  // Category counts (dynamic)
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const cat of categories) {
      if (cat === "All") continue;
      counts[cat] = labs.filter((l) => l.category === cat).length;
    }
    return counts;
  }, []);

  const totalHints = Object.values(hintCounts).reduce((s, v) => s + v, 0);

  // Filtered labs for search + category
  const filteredLabs = useMemo(() => {
    return labsWithProgress.filter(({ lab }) => {
      const matchesCategory =
        activeCategory === "All" || lab.category === activeCategory;
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        lab.title.toLowerCase().includes(q) ||
        lab.description.toLowerCase().includes(q) ||
        lab.skills.some((s) => s.toLowerCase().includes(q));
      return matchesCategory && matchesSearch;
    });
  }, [labsWithProgress, activeCategory, searchQuery]);

  // ── Real GitHub connect ────────────────────────────────────────────────
  // Redirects to the backend's real GitHub OAuth flow (routers/oauth.py),
  // which redirects to github.com, then back to /dashboard on success.
  const handleConnectGithub = () => {
    if (connectingGithub) return; // prevent double-clicks
    const token = getToken();
    if (!token) return;
    setDisconnectGithubError(null);
    setConnectingGithub(true);
    window.location.href = authApi.githubConnectUrl(token, "/dashboard");
  };

  const handleDisconnectGithub = async () => {
    if (disconnectingGithub) return;
    setDisconnectingGithub(true);
    setDisconnectGithubError(null);
    try {
      await githubApi.disconnect();
      setGithubRepos(null);
      setGithubReposError(null);
    } catch (err) {
      // The backend call may have still partially succeeded even on a
      // thrown error, so still surface what actually happened instead of
      // pretending it worked.
      setDisconnectGithubError(
        err instanceof ApiError ? err.message : "Could not disconnect your GitHub account. Please try again."
      );
    } finally {
      // Always reconcile against the server's actual state — whether the
      // call above succeeded or failed — so the UI never gets stuck
      // showing "Connected" when it isn't (or vice versa).
      await refreshUser();
      setDisconnectingGithub(false);
    }
  };

  const loadGithubRepos = useCallback(async () => {
    setGithubReposLoading(true);
    setGithubReposError(null);
    try {
      const repos = await githubApi.repos();
      setGithubRepos(repos);
    } catch (err) {
      setGithubRepos(null);
      if (err instanceof ApiError) {
        setGithubReposError(err.message);
      } else {
        setGithubReposError("Could not load your GitHub repositories. Please try again.");
      }
    } finally {
      setGithubReposLoading(false);
    }
  }, []);

  // Fetch real repos whenever the user is connected. Also handles landing
  // back on /dashboard?github_status=success after the OAuth redirect.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("github_status") || params.get("github_error")) {
      window.history.replaceState({}, "", window.location.pathname);
      refreshUser();
    }
  }, []);

  useEffect(() => {
    if (user?.githubConnected) {
      loadGithubRepos();
    } else {
      setGithubRepos(null);
      setGithubReposError(null);
    }
  }, [user?.githubConnected, loadGithubRepos]);

  const openMentor = (lab: Lab) => {
    setActiveMentorChallenge({
      id: lab.id,
      title: lab.title,
      category: lab.category,
      difficulty: lab.difficulty,
    });
    setMentorOpen(true);
  };

  const handleHintUsed = (challengeId: string, newCount: number) => {
    const updated = { ...hintCounts, [challengeId]: newCount };
    setHintCounts(updated);
    localStorage.setItem("cp_hint_counts", JSON.stringify(updated));
  };

  const handleOpenLab = (lab: Lab) => {
    navigate(`/dashboard/lab/${lab.id}`);
  };

  return (
    <div className="container mx-auto px-6 max-w-7xl">
      {/* Header */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="mb-10">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-10 h-10 rounded-xl bg-primary/20 flex items-center justify-center border border-primary/30">
            <Terminal className="text-primary" size={20} />
          </div>
          <h1 className="text-3xl font-bold tracking-tight">My Dashboard</h1>
        </div>
        <p className="text-muted-foreground text-lg flex flex-wrap items-center gap-2">
          Welcome back, <span className="font-medium text-foreground">{user.name}</span>
          <span className="opacity-40">|</span>
          <span>{user.university}</span>
          <span className="opacity-40">|</span>
          <span className="text-secondary">{user.major}</span>
        </p>
      </motion.div>

      {/* Stats Row — all dynamically computed */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
        {[
          { label: "Total Score",    value: totalScore.toLocaleString('en-US'), icon: <Trophy size={20} className="text-primary" />,    sub: `${completed} lab${completed !== 1 ? "s" : ""} completed`, subColor: "text-muted-foreground" },
          { label: "Labs Completed", value: `${completed} / ${labs.length}`, icon: <ShieldCheck size={20} className="text-success" />, sub: `${labs.length > 0 ? Math.round(completed / labs.length * 100) : 0}% done`, subColor: "text-muted-foreground" },
          { label: "In Progress",    value: String(inProgress),           icon: <GitBranch size={20} className="text-secondary" />, sub: `${notStarted} not started`, subColor: "text-muted-foreground" },
          { label: "Not Started",    value: String(notStarted),            icon: <Clock size={20} className="text-muted-foreground" />, sub: `${labs.length} total labs`, subColor: "text-muted-foreground" },
        ].map((s, i) => (
          <motion.div key={i} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 + i * 0.07 }}
            className="bg-card border border-border/50 rounded-2xl p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-3 text-muted-foreground text-sm font-medium">
              {s.icon} {s.label}
            </div>
            <div className="text-2xl font-bold mb-1">{s.value}</div>
            <div className={cn("text-xs", s.subColor)}>{s.sub}</div>
          </motion.div>
        ))}
      </div>

      {/* GitHub + AI Summary row */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
        {/* GitHub */}
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 }}
          className="bg-card border border-border/50 rounded-2xl p-5 hover:border-primary/40 transition-colors">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <SiGithub size={16} /> GitHub Portfolio
            </div>
            {user.githubConnected ? (
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-success opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-success" />
              </span>
            ) : (
              <span className="text-xs text-muted-foreground">Not connected</span>
            )}
          </div>

          {user.githubConnected && user.githubUsername ? (
            <>
              <div className="flex items-center justify-between gap-2 mb-4">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 size={15} className="text-success shrink-0" />
                  <a
                    href={`https://github.com/${user.githubUsername}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-sm text-primary hover:underline truncate"
                  >
                    github.com/{user.githubUsername}
                  </a>
                </div>
                <button
                  onClick={loadGithubRepos}
                  disabled={githubReposLoading}
                  title="Refresh GitHub data"
                  className="shrink-0 p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50"
                >
                  <RefreshCw size={14} className={cn(githubReposLoading && "animate-spin")} />
                </button>
              </div>

              {/* Real repos — fetched from GitHub via the backend (see
                  lib/api.ts githubApi.repos / routers/github.py). */}
              {githubReposLoading && !githubRepos ? (
                <div className="mb-4 space-y-2">
                  <Skeleton className="h-9 w-full rounded-lg" />
                  <Skeleton className="h-9 w-full rounded-lg" />
                  <Skeleton className="h-9 w-full rounded-lg" />
                </div>
              ) : githubReposError ? (
                <div className="mb-4 flex items-start gap-2 px-3 py-2.5 rounded-lg bg-destructive/5 border border-destructive/20 text-xs text-destructive">
                  <AlertCircle size={14} className="shrink-0 mt-0.5" />
                  <span>{githubReposError}</span>
                </div>
              ) : githubRepos && githubRepos.length === 0 ? (
                <div className="mb-4 flex flex-col items-center text-center gap-1.5 px-3 py-6 rounded-lg bg-background/50 border border-dashed border-border/60">
                  <FolderGit2 size={20} className="text-muted-foreground/60" />
                  <p className="text-xs text-muted-foreground">You don't have any repositories to display.</p>
                </div>
              ) : githubRepos ? (
                <div className="mb-4 space-y-2 max-h-64 overflow-y-auto pr-1">
                  {githubRepos.slice(0, 6).map((repo) => (
                    <div key={repo.full_name} className="bg-background/50 rounded-lg px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <a
                          href={repo.html_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-1.5 text-xs font-medium text-primary hover:underline truncate min-w-0"
                        >
                          <GitBranch size={12} className="shrink-0" />
                          <span className="truncate">{repo.name}</span>
                        </a>
                        <div className="shrink-0 flex items-center gap-2 text-[10px] text-muted-foreground">
                          <span className="flex items-center gap-0.5"><Star size={10} /> {repo.stargazers_count}</span>
                          <span className="flex items-center gap-0.5"><GitFork size={10} /> {repo.forks_count}</span>
                        </div>
                      </div>
                      {repo.description && (
                        <p className="text-[11px] text-muted-foreground mt-1 truncate">{repo.description}</p>
                      )}
                      <div className="flex items-center gap-2 mt-1 text-[10px] text-muted-foreground/80">
                        {repo.language && <span>{repo.language}</span>}
                        {repo.pushed_at && <span>Updated {timeAgo(repo.pushed_at)}</span>}
                      </div>
                    </div>
                  ))}
                  {githubRepos.length > 6 && (
                    <p className="text-[11px] text-muted-foreground text-center pt-1">
                      +{githubRepos.length - 6} more on GitHub
                    </p>
                  )}
                </div>
              ) : null}

              {disconnectGithubError && (
                <p className="mb-2 text-[11px] text-destructive flex items-center gap-1">
                  <AlertCircle size={11} className="shrink-0" />
                  {disconnectGithubError}
                </p>
              )}

              <div className="flex gap-2">
                <a
                  href={`https://github.com/${user.githubUsername}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 text-center px-3 py-2 rounded-lg bg-primary/10 border border-primary/30 text-primary text-xs font-medium hover:bg-primary/20 transition-colors"
                >
                  View Portfolio
                </a>
                <button
                  onClick={handleDisconnectGithub}
                  disabled={disconnectingGithub}
                  className="px-3 py-2 rounded-lg bg-muted border border-border/50 text-muted-foreground text-xs font-medium hover:text-destructive hover:border-destructive/30 hover:bg-destructive/10 transition-colors disabled:opacity-50"
                >
                  {disconnectingGithub ? "Disconnecting..." : "Disconnect"}
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground leading-relaxed">
                Link your GitHub account to display your security projects and portfolio to instructors and recruiters.
              </p>
              <button
                onClick={handleConnectGithub}
                disabled={connectingGithub}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-foreground text-background text-xs font-medium hover:opacity-90 transition-opacity disabled:opacity-70 disabled:cursor-not-allowed"
              >
                {connectingGithub ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-background/40 border-t-background rounded-full animate-spin" />
                    Connecting to GitHub...
                  </>
                ) : (
                  <>
                    <SiGithub size={14} /> Connect GitHub
                  </>
                )}
              </button>
            </div>
          )}
        </motion.div>

        {/* AI Usage Summary */}
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.45 }}
          className="bg-card border border-border/50 rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-4 text-sm font-medium text-muted-foreground">
            <BrainCircuit size={16} className="text-secondary" /> AI Hints Summary
          </div>
          <div className="grid grid-cols-2 gap-3 mb-3">
            <div className="bg-background/50 rounded-lg p-3 text-center">
              <div className="text-xl font-bold">{totalHints}</div>
              <div className="text-xs text-muted-foreground mt-1">Total Hints Used</div>
            </div>
            <div className="bg-background/50 rounded-lg p-3 text-center">
              <div className={cn("text-xl font-bold",
                totalHints > 15 ? "text-destructive" : totalHints > 7 ? "text-warning" : "text-success")}>
                {totalHints > 15 ? "High" : totalHints > 7 ? "Medium" : "Low"}
              </div>
              <div className="text-xs text-muted-foreground mt-1">Dependency Level</div>
            </div>
          </div>
          {totalHints > 7 && (
            <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-warning/10 border border-warning/20 text-warning text-xs">
              <AlertTriangle size={14} className="shrink-0 mt-0.5" />
              Consider reviewing flagged topics without AI assistance to strengthen independent skills.
            </div>
          )}
        </motion.div>
      </div>

      {/* My Activity — login/logout history for this account */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.48 }}
        className="bg-card border border-border/50 rounded-2xl p-5 mb-8">
        <div className="flex items-center gap-2 mb-4 text-sm font-medium text-muted-foreground">
          <History size={16} className="text-secondary" /> My Activity
        </div>

        {sessionsLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-9 w-full rounded-lg" />
            <Skeleton className="h-9 w-full rounded-lg" />
          </div>
        ) : sessionsError ? (
          <div className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-destructive/5 border border-destructive/20 text-xs text-destructive">
            <AlertCircle size={14} className="shrink-0 mt-0.5" />
            <span>{sessionsError}</span>
          </div>
        ) : sessions && sessions.length > 0 ? (
          <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
            {sessions.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-3 bg-background/50 rounded-lg px-3 py-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  {s.logout_at ? (
                    <LogOut size={12} className="text-muted-foreground shrink-0" />
                  ) : (
                    <LogIn size={12} className="text-success shrink-0" />
                  )}
                  <span className="text-foreground truncate">{formatTimestamp(s.login_at)}</span>
                  <span className="hidden sm:flex items-center gap-1 text-muted-foreground/70">
                    <ProviderIcon provider={s.provider} /> {s.provider}
                  </span>
                </div>
                <span className={cn(
                  "shrink-0 font-medium",
                  s.logout_at ? "text-muted-foreground" : "text-success"
                )}>
                  {formatDuration(s.login_at, s.logout_at)}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">No session history yet.</p>
        )}
      </motion.div>

      {/* Tabs */}
      <div className="flex gap-1 mb-6 bg-muted/30 p-1 rounded-xl w-fit">
        {(["labs", "quizzes"] as const).map(t => (
          <button key={t} onClick={() => setTab(t)}
            className={cn("px-5 py-2 rounded-lg text-sm font-medium capitalize transition-all",
              tab === t ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            )}>
            {t}
          </button>
        ))}
      </div>

      {tab === "quizzes" ? (
        <StudentQuiz />
      ) : (
        <>
          {/* Labs section with search + filter */}
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5 }}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
              <h2 className="text-2xl font-bold flex items-center gap-2">
                <ShieldCheck className="text-primary" /> Cybersecurity Labs
              </h2>

              {/* Search */}
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search labs, skills…"
                  className="pl-9 pr-4 py-2 rounded-lg bg-card border border-border/50 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary/50 transition-colors w-full sm:w-64"
                />
              </div>
            </div>

            {/* Category filter chips */}
            <div className="flex flex-wrap gap-2 mb-6">
              {categories.map((cat) => {
                const isActive = activeCategory === cat;
                const count = cat === "All" ? labs.length : (categoryCounts[cat] ?? 0);
                return (
                  <button
                    key={cat}
                    onClick={() => setActiveCategory(cat)}
                    className={cn(
                      "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-all",
                      isActive
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-card border-border/50 text-muted-foreground hover:text-foreground hover:border-primary/30",
                    )}
                  >
                    {cat}
                    <span className={cn(
                      "text-[10px] px-1.5 py-0.5 rounded-full",
                      isActive ? "bg-primary-foreground/20" : "bg-muted",
                    )}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Lab cards grid */}
            {filteredLabs.length === 0 ? (
              <div className="text-center py-16 text-muted-foreground">
                <Search size={32} className="mx-auto mb-3 opacity-40" />
                <p className="text-sm">No labs match your search. Try a different keyword or category.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredLabs.map(({ lab, status, earnedPoints, progressPercent }, idx) => (
                  <LabCard
                    key={lab.id}
                    lab={lab}
                    status={status}
                    progressPercent={progressPercent}
                    earnedScore={earnedPoints}
                    index={idx}
                    onOpen={handleOpenLab}
                  />
                ))}
              </div>
            )}

            {/* AI Mentor quick access for any lab */}
            <div className="mt-6 flex flex-wrap gap-2">
              {labs.slice(0, 4).map((lab) => {
                const labHints = hintCounts[lab.id] || 0;
                return (
                  <button
                    key={lab.id}
                    onClick={() => openMentor(lab)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary/10 border border-primary/30 text-primary text-xs font-medium hover:bg-primary/20 hover:border-primary/50 transition-all whitespace-nowrap"
                  >
                    <MessageSquare size={12} />
                    Ask AI: {lab.title}
                    {labHints > 0 && (
                      <span className="text-[10px] text-muted-foreground ml-1">({labHints}x)</span>
                    )}
                  </button>
                );
              })}
            </div>
          </motion.div>

          {/* Career/Portfolio CTA */}
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.9 }}
            className="mt-8 p-6 rounded-2xl bg-gradient-to-r from-primary/10 to-secondary/10 border border-primary/20">
            <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <TrendingUp size={18} className="text-primary" />
                  <h3 className="font-semibold">Build Your Security Portfolio</h3>
                </div>
                <p className="text-sm text-muted-foreground">
                  {user.githubConnected
                    ? "Your GitHub is connected. Share your completed labs and projects with instructors and recruiters."
                    : "Connect your GitHub to showcase your completed labs and security projects to recruiters."}
                </p>
              </div>
              {user.githubConnected && user.githubUsername ? (
                <a
                  href={`https://github.com/${user.githubUsername}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 flex items-center gap-2 px-5 py-2 rounded-xl bg-primary text-white font-medium text-sm hover:bg-primary/90 transition-colors"
                >
                  <SiGithub size={15} /> View Profile
                </a>
              ) : (
                <button
                  onClick={handleConnectGithub}
                  disabled={connectingGithub}
                  className="shrink-0 flex items-center gap-2 px-5 py-2 rounded-xl bg-foreground text-background font-medium text-sm hover:opacity-90 transition-opacity disabled:opacity-70 disabled:cursor-not-allowed"
                >
                  {connectingGithub ? (
                    <>
                      <span className="w-3.5 h-3.5 border-2 border-background/40 border-t-background rounded-full animate-spin" />
                      Connecting to GitHub...
                    </>
                  ) : (
                    <>
                      <SiGithub size={15} /> Connect GitHub
                    </>
                  )}
                </button>
              )}
            </div>
          </motion.div>
        </>
      )}

      {/* AI Mentor Chat Panel */}
      {activeMentorChallenge && (
        <AiMentorChat
          isOpen={mentorOpen}
          onClose={() => setMentorOpen(false)}
          challenge={activeMentorChallenge}
          initialHintsUsed={hintCounts[activeMentorChallenge.id] || 0}
          onHintUsed={(count) => handleHintUsed(activeMentorChallenge.id, count)}
        />
      )}
    </div>
  );
}
