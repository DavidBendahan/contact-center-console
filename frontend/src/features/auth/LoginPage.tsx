import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { toAppError } from "../../api/errors";
import { useAppSelector } from "../../app/hooks";
import { ErrorBanner } from "../../components/ErrorBanner";
import { Icon, type IconName } from "../../components/Icon";
import { BrandMark } from "../../components/Layout";
import { useLoginMutation } from "./authApi";
import { selectAuthStatus } from "./authSlice";

const POINTS: { icon: IconName; title: string; text: string }[] = [
  {
    icon: "shield",
    title: "Only your customers",
    text: "Each agent sees and edits only the customers assigned to them.",
  },
  {
    icon: "check",
    title: "No lost edits",
    text: "If two people change a customer, nothing is silently overwritten.",
  },
  {
    icon: "bolt",
    title: "Never logged twice",
    text: "A call saved during a network drop is recorded once.",
  },
];

export function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [login, { isLoading, error }] = useLoginMutation();
  const status = useAppSelector(selectAuthStatus);
  const navigate = useNavigate();
  const location = useLocation();
  const from =
    (location.state as { from?: string } | null)?.from ?? "/contacts";

  if (status === "authenticated") return <Navigate to={from} replace />;

  const appError = error ? toAppError(error) : null;
  // Field errors (bad credentials) are shown inline; anything else as a banner.
  const fieldError =
    appError?.fieldErrors.email?.[0] ?? appError?.fieldErrors.password?.[0];

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    try {
      await login({ email, password }).unwrap();
      navigate(from, { replace: true });
    } catch {
      // Rendered from `error` above.
    }
  }

  return (
    <main className="login">
      <section className="login-art">
        <div className="brand">
          <BrandMark size={22} />
          <span className="brand-name" style={{ fontSize: 18 }}>
            Contact Center
          </span>
        </div>
        <div className="login-pitch">
          <h2>Every customer, every conversation, in one calm place.</h2>
          <p>
            Agents work their own customers. Team leads see the whole floor,
            reassign and archive.
          </p>
        </div>
        <div className="login-points">
          {POINTS.map((p) => (
            <div key={p.title} className="login-point">
              <span className="pi" aria-hidden="true">
                <Icon name={p.icon} size={17} />
              </span>
              <b>{p.title}</b>
              <span>{p.text}</span>
            </div>
          ))}
        </div>
      </section>
      <div className="login-side">
        <form className="login-card" onSubmit={onSubmit} noValidate>
          <div className="stack-sm" style={{ gap: 6 }}>
            <h1>Welcome back</h1>
            <p className="muted">Sign in to manage your contacts.</p>
          </div>

          {appError && !fieldError && <ErrorBanner error={appError} />}

          <label>
            Work email
            <input
              type="email"
              placeholder="name@company.com"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          <label>
            Password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          {fieldError && (
            <p className="field-error" role="alert">
              {fieldError}
            </p>
          )}

          <button
            type="submit"
            className="btn"
            disabled={isLoading || !email || !password}
          >
            {isLoading ? "Signing in…" : "Sign in"}
          </button>

          {import.meta.env.VITE_DEMO === "1" && (
            <div className="demo-accounts-login">
              <span className="small muted">
                Live demo: sign in with one click (password: password)
              </span>
              <div className="row">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setEmail("agent@example.com");
                    setPassword("password");
                  }}
                >
                  Agent · Noa Cohen
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setEmail("lead@example.com");
                    setPassword("password");
                  }}
                >
                  Team lead · Tamar Levi
                </button>
              </div>
            </div>
          )}
        </form>
      </div>
    </main>
  );
}
