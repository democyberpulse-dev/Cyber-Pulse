import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { motion } from "framer-motion";
import { ArrowRight, Check, ExternalLink, AlertCircle } from "lucide-react";
import { SiGithub } from "react-icons/si";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/auth";
import { useProtectedRoute } from "@/hooks/use-routes";
import { cn } from "@/lib/utils";
import { authApi, getToken } from "@/lib/api";

// Human-readable messages for the `github_error` codes the backend may send
// back on /onboarding/github (see cyberpulse-backend/app/routers/auth.py
// `github_callback`/`github_start` — these six are the only codes ever sent
// as `github_error`; `access_denied`/`session_error` belong to the separate
// /auth-callback Google flow and are never emitted here).
const GITHUB_ERROR_MESSAGES: Record<string, string> = {
  config: "GitHub sign-in is not configured yet. Please contact support.",
  no_code: "GitHub didn't return an authorization code. Please try again.",
  invalid_token: "GitHub couldn't issue an access token for this request. Please try again.",
  state_mismatch: "The connection request expired or was tampered with. Please try again.",
  rate_limited: "GitHub's API rate limit was reached. Please try again shortly.",
  server_error: "An unexpected error occurred while contacting GitHub. Please try again.",
};

export default function OnboardingGithub() {
  const { user, isLoading } = useProtectedRoute("/register");
  const { refreshUser } = useAuth();
  const [, setLocation] = useLocation();

  const [error, setError] = useState<string | null>(null);
  const [checkingRedirect, setCheckingRedirect] = useState(true);

  // Handle the redirect back from GitHub: /onboarding/github?github_status=success&github_login=...
  // or ?github_error=<code>. This runs once on mount, whether or not this
  // page was ever reached via that redirect.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const errorCode = params.get("github_error");
    const status = params.get("github_status");

    if (errorCode) {
      setError(GITHUB_ERROR_MESSAGES[errorCode] || "An unknown error occurred connecting GitHub. Please try again.");
      window.history.replaceState({}, "", window.location.pathname);
      setCheckingRedirect(false);
      return;
    }

    if (status === "success") {
      // The backend already saved github_connected/github_username on the
      // user's record — pull the fresh copy instead of trusting local state.
      refreshUser().finally(() => {
        window.history.replaceState({}, "", window.location.pathname);
        setCheckingRedirect(false);
      });
      return;
    }

    setCheckingRedirect(false);
  }, []);

  if (isLoading || checkingRedirect || !user) return null;

  // Route guard
  if (!user.major) {
    setLocation("/onboarding/major");
    return null;
  }

  const connected = !!user.githubConnected && !!user.githubUsername;

  const handleConnect = () => {
    const token = getToken();
    if (!token) {
      setError("Your session expired. Please sign in again.");
      return;
    }
    setError(null);
    // Real GitHub OAuth redirect — see routers/auth.py `/api/auth/github`.
    window.location.href = authApi.githubConnectUrl(token, "/onboarding/github");
  };

  const handleNext = () => {
    if (connected) {
      setLocation("/onboarding/confirmation");
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col relative overflow-hidden">
      {/* Top Progress Bar - Step 4 of 5 (80%) */}
      <div className="w-full h-1 bg-card">
        <motion.div 
          initial={{ width: "60%" }}
          animate={{ width: "80%" }}
          className="h-full bg-primary"
        />
      </div>

      {/* Decorative ambient background */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-secondary/10 rounded-full blur-[120px] pointer-events-none opacity-40" />

      <div className="flex-1 flex flex-col items-center justify-center p-6 relative z-10">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="w-full max-w-md text-center"
        >
          <div className="mb-8">
            <div className="inline-flex items-center justify-center w-20 h-20 rounded-2xl bg-card border border-border mb-6 shadow-xl relative">
              <SiGithub className="text-foreground" size={40} />
              {connected && (
                <motion.div 
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  className="absolute -bottom-2 -right-2 bg-success text-white rounded-full p-1 border-2 border-background"
                >
                  <Check size={14} strokeWidth={3} />
                </motion.div>
              )}
            </div>
            <h1 className="text-3xl font-bold mb-3 tracking-tight">Link Your Portfolio</h1>
            <p className="text-muted-foreground">
              CyberPulse displays your real GitHub repositories on your dashboard as verifiable proof of your skills.
            </p>
          </div>

          <div className="bg-card/50 border border-border/50 rounded-2xl p-8 backdrop-blur-sm shadow-xl">
            {error && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex items-center gap-3 p-4 rounded-xl border border-destructive/30 bg-destructive/5 mb-4 text-left"
              >
                <AlertCircle size={20} className="text-destructive shrink-0" />
                <p className="text-sm text-destructive">{error}</p>
              </motion.div>
            )}

            {!connected ? (
              <div className="flex flex-col items-center">
                <Button
                  size="lg"
                  onClick={handleConnect}
                  className="w-full h-14 text-base relative overflow-hidden group bg-white text-black hover:bg-gray-200"
                >
                  <SiGithub className="mr-3 h-5 w-5" />
                  Connect GitHub Account
                </Button>
                <p className="mt-4 text-xs text-muted-foreground">
                  You'll be redirected to GitHub to authorize CyberPulse. We only request read access to your public profile and repositories.
                </p>
              </div>
            ) : (
              <motion.div 
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="flex flex-col space-y-4 text-left"
              >
                <div className="flex items-center gap-3 p-4 rounded-xl border border-success/30 bg-success/5 mb-2">
                  <div className="w-10 h-10 rounded-full bg-success/20 flex items-center justify-center text-success overflow-hidden">
                    <img
                      src={`https://github.com/${user.githubUsername}.png`}
                      alt={user.githubUsername}
                      className="w-full h-full object-cover rounded-full"
                      onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }}
                    />
                  </div>
                  <div>
                    <p className="font-semibold text-success">Account Linked Successfully</p>
                    <p className="text-xs text-muted-foreground">@{user.githubUsername}</p>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-sm font-medium text-foreground">Profile Link</label>
                  <a
                    href={`https://github.com/${user.githubUsername}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 h-12 px-3 rounded-md border border-border bg-muted/30 text-muted-foreground text-sm overflow-hidden hover:text-foreground transition-colors"
                  >
                    <ExternalLink size={16} className="shrink-0" />
                    <span className="truncate">github.com/{user.githubUsername}</span>
                  </a>
                </div>
              </motion.div>
            )}
          </div>

          <div className="mt-12 flex justify-between items-center">
            <Button 
              variant="ghost" 
              onClick={() => setLocation("/onboarding/major")}
              className="text-muted-foreground"
            >
              Back
            </Button>
            <Button 
              size="lg" 
              onClick={handleNext} 
              disabled={!connected}
              className={cn("h-12 px-8 group", connected ? "glow-primary" : "")}
            >
              Complete Setup
              <ArrowRight className="ml-2 w-4 h-4 group-hover:translate-x-1 transition-transform" />
            </Button>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
