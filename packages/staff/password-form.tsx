"use client";
import "./forms.css";
import { authRetryMessage } from "../i18n/src/auth-retry";
import { useEffect, useRef, useState } from "react";

const copy = {
  en: {
    signIn: "Sign in",
    forgot: "Forgot password",
    setPassword: "Set password",
    email: "Email",
    code: "Email reset code",
    password: "Password",
    newPassword: "New password (8–128 characters)",
    confirm: "Confirm new password",
    send: "Email reset code",
    save: "Save password",
    requestAgain: "Request another code or change email",
    back: "Back to sign in",
    mismatch: "Passwords do not match.",
    sent: "If your account exists, check your email and spam folder for a reset code.",
    saved: "Password saved. Sign in with your new password.",
    failed: "Could not complete the request. Please try again.",
    unavailable: "Password reset email is unavailable. Contact your administrator.",
    invalidCode: "Check your code and password. If the code has expired, request a new one.",
    invalidCredentials: "Check your email and password and try again.",
  },
  "de-AT": {
    signIn: "Anmelden",
    forgot: "Passwort vergessen",
    setPassword: "Passwort festlegen",
    email: "E-Mail-Adresse",
    code: "Code aus der E-Mail",
    password: "Passwort",
    newPassword: "Neues Passwort (8–128 Zeichen)",
    confirm: "Neues Passwort bestätigen",
    send: "Code per E-Mail anfordern",
    save: "Passwort speichern",
    requestAgain: "Neuen Code anfordern oder E-Mail-Adresse ändern",
    back: "Zurück zur Anmeldung",
    mismatch: "Die Passwörter stimmen nicht überein.",
    sent: "Wenn dein Konto existiert, findest du den Code in deinem Posteingang oder Spamordner.",
    saved: "Passwort gespeichert. Melde dich mit deinem neuen Passwort an.",
    failed: "Die Anfrage konnte nicht abgeschlossen werden. Versuche es erneut.",
    unavailable: "Der E-Mail-Versand ist derzeit nicht verfügbar. Wende dich an die Administration.",
    invalidCode: "Überprüfe Code und Passwort. Falls der Code abgelaufen ist, fordere einen neuen an.",
    invalidCredentials: "Überprüfe deine E-Mail-Adresse und dein Passwort und versuche es erneut.",
  },
};

export function PasswordForm({
  role,
  initial = "sign-in",
  focusOnMount = false,
  locale = "en",
}: {
  role: "admin" | "business";
  initial?: "forgot-password" | "sign-in";
  focusOnMount?: boolean;
  locale?: keyof typeof copy;
}) {
  const t = copy[locale];
  const [step, setStep] = useState<
    "sign-in" | "forgot-password" | "set-password"
  >(initial);
  const [email, setEmail] = useState("");
  const [setup, setSetup] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const enteringResetCode = step === "set-password" && !setup;
  const formRef = useRef<HTMLFormElement>(null);
  const previousStep = useRef(focusOnMount ? null : step);
  useEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    formRef.current?.querySelector<HTMLInputElement>("input")?.focus();
  }, [step]);

  return (
    <form
      lang={locale}
      ref={formRef}
      className={
        role === "admin"
          ? "admin-login-form staff-form"
          : "studio-form staff-form"
      }
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const data = Object.fromEntries(new FormData(e.currentTarget));
        if (step === "set-password" && data.password !== data.confirm) {
          setMessage(t.mismatch);
          e.currentTarget.querySelector<HTMLInputElement>('input[name="confirm"]')?.focus();
          return;
        }
        setBusy(true);
        setMessage("");
        try {
          const response = await fetch("/api/v1/" + role + "/auth/" + step, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...data, token: setup || data.token }),
          });
          if (response.status === 429) {
            setMessage(authRetryMessage(
              response.headers.get("Retry-After"),
              locale === "de-AT",
            ));
            return;
          }
          const result = response.ok ? await response.json() : null;
          if (!response.ok) {
            if (step === "forgot-password" && response.status === 503) setMessage(t.unavailable);
            else if (step === "set-password" && response.status === 400) setMessage(t.invalidCode);
            else if (step === "sign-in" && response.status === 401) setMessage(t.invalidCredentials);
            else setMessage(t.failed);
          } else if (result.setupToken) {
            setSetup(result.setupToken);
            setStep("set-password");
          } else if (step === "forgot-password") {
            setStep("set-password");
            setMessage(t.sent);
          } else if (step === "set-password") {
            setSetup("");
            setStep("sign-in");
            setMessage(t.saved);
          } else
            location.assign(role === "admin" ? "/dashboard" : "/onboarding");
        } catch {
          setMessage(t.failed);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>
        {step === "sign-in"
          ? t.signIn
          : step === "forgot-password"
            ? t.forgot
            : t.setPassword}
      </h2>
      {step !== "set-password" && (
        <label>
          {t.email}
          <input name="email" type="email" autoComplete="username" required
            value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
      )}
      {enteringResetCode && (
        <label>
          {t.code}
          <input required name="token" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} />
        </label>
      )}
      {step !== "forgot-password" && (
        <label>
          {step === "set-password" ? t.newPassword : t.password}
          <input
            key={step}
            required
            name="password"
            type="password"
            minLength={step === "set-password" ? 8 : 1}
            maxLength={128}
            autoComplete={
              step === "sign-in" ? "current-password" : "new-password"
            }
          />
        </label>
      )}
      {step === "set-password" && (
        <label>
          {t.confirm}
          <input
            required
            name="confirm"
            type="password"
            autoComplete="new-password"
          />
        </label>
      )}
      <button disabled={busy}>
        {step === "sign-in"
          ? t.signIn
          : step === "forgot-password"
            ? t.send
            : t.save}
      </button>
      {enteringResetCode && <button
        disabled={busy}
        type="button"
        onClick={() => {
          setMessage("");
          setStep("forgot-password");
        }}
      >
        {t.requestAgain}
      </button>}
      <button
        disabled={busy}
        type="button"
        onClick={() => {
          setSetup("");
          setMessage("");
          setStep(step === "sign-in" ? "forgot-password" : "sign-in");
        }}
      >
        {step === "sign-in" ? t.forgot : t.back}
      </button>
      <output role="status">{message}</output>
    </form>
  );
}
