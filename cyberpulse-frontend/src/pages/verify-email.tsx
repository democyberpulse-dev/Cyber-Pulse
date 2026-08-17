import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { motion } from "framer-motion";
import { Terminal, AlertCircle, CheckCircle2, MailCheck } from "lucide-react";

// Landing page for the link clicked in the verification email. The backend
// (GET /api/auth/verify-email) never returns JSON here — it redirects the
// browser straight to this route with a `status` (and optional `code`)
// query param, mirroring how /auth-callback reads Google's redirect. See
// routers/auth.py::verify_email.
const ERROR_MESSAGES: Record<string, string> = {
  invalid_token: "This verification link is invalid or has expired. Request a new one from the login page.",
};

export default function VerifyEmail() {
  const [, setLocation] = useLocation();
  const [status, setStatus] = useState<"success" | "already_verified" | "error">("error");
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const s = params.get("status");
    const code = params.get("code");

    if (s === "success" || s === "already_verified") {
      setStatus(s);
    } else {
      setStatus("error");
      setErrorMessage(
        (code && ERROR_MESSAGES[code]) || "We couldn't verify your email. The link may be invalid or expired."
      );
    }
  }, []);

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center p-6">
      <div className="flex items-center gap-2 mb-12 text-foreground">
        <Terminal size={28} className="text-primary" />
        <span className="text-2xl font-bold tracking-tight">
          Cyber<span className="text-primary">Pulse</span>
        </span>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-sm text-center"
      >
        {status === "success" && (
          <div className="flex flex-col items-center gap-4">
            <motion.div
              initial={{ scale: 0.8 }}
              animate={{ scale: 1 }}
              transition={{ type: "spring", stiffness: 260, damping: 20 }}
              className="w-16 h-16 rounded-2xl bg-success/10 border border-success/20 flex items-center justify-center"
            >
              <CheckCircle2 size={28} className="text-success" />
            </motion.div>
            <div>
              <h2 className="text-xl font-semibold mb-1">Email verified!</h2>
              <p className="text-sm text-muted-foreground mb-6">You can now sign in to your account.</p>
              <button
                onClick={() => setLocation("/login")}
                className="px-6 py-2.5 rounded-xl bg-primary text-white font-medium text-sm hover:bg-primary/90 transition-colors"
              >
                Sign In
              </button>
            </div>
          </div>
        )}

        {status === "already_verified" && (
          <div className="flex flex-col items-center gap-4">
            <div className="w-16 h-16 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center">
              <MailCheck size={28} className="text-primary" />
            </div>
            <div>
              <h2 className="text-xl font-semibold mb-1">Already verified</h2>
              <p className="text-sm text-muted-foreground mb-6">
                This email was already confirmed — go ahead and sign in.
              </p>
              <button
                onClick={() => setLocation("/login")}
                className="px-6 py-2.5 rounded-xl bg-primary text-white font-medium text-sm hover:bg-primary/90 transition-colors"
              >
                Sign In
              </button>
            </div>
          </div>
        )}

        {status === "error" && (
          <div className="flex flex-col items-center gap-4">
            <div className="w-16 h-16 rounded-2xl bg-destructive/10 border border-destructive/20 flex items-center justify-center">
              <AlertCircle size={28} className="text-destructive" />
            </div>
            <div>
              <h2 className="text-xl font-semibold mb-2">Verification failed</h2>
              <p className="text-sm text-muted-foreground leading-relaxed mb-6">{errorMessage}</p>
              <button
                onClick={() => setLocation("/login")}
                className="px-6 py-2.5 rounded-xl bg-primary text-white font-medium text-sm hover:bg-primary/90 transition-colors"
              >
                Back to Sign In
              </button>
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
}
