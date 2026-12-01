"use client";

import { Button, Form, TextField, Input, Label } from "@heroui/react";
import { PasswordForm } from "../../../../packages/staff/password-form";
import { authRetryMessage } from "../../../../packages/i18n/src/auth-retry";
import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";

export function LoginForm() {
  const t = useTranslations("Admin.login");
  const [visible, setVisible] = useState(false);
  const german = useLocale().startsWith("de");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const [recover, setRecover] = useState(false);
  if (recover) return <PasswordForm role="admin" initial="forgot-password" focusOnMount locale={german ? "de-AT" : "en"} />;
  return (
    <Form
      className="admin-login-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        const form = new FormData(event.currentTarget);
        setBusy(true);
        setMessage("");
        const response = await fetch("/api/v1/admin/auth/sign-in", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(Object.fromEntries(form)),
        }).catch(() => null);
        if (response?.ok) {
          location.assign("/dashboard");
          return;
        }
        setBusy(false);
        if (response?.status === 429) {
          setMessage(authRetryMessage(response.headers.get("Retry-After"), german));
        } else {
          setMessage(t(response?.status === 401 ? "invalidCredentials" : "unavailable"));
        }
      }}
    >
      <TextField type="email" name="email" isRequired>
        <Label>{t("email")}</Label>
        <Input autoComplete="username" />
      </TextField>
      <TextField
        type={visible ? "text" : "password"}
        name="password"
        isRequired
      >
        <Label>{t("password")}</Label>
        <Input autoComplete="current-password" />
      </TextField>
      <Button
        type="button"
        variant="ghost"
        onPress={() => setVisible(!visible)}
      >
        {visible ? <EyeOff size={16} /> : <Eye size={16} />}{" "}
        {t(visible ? "hide" : "show")}
      </Button>
      <Button type="submit" isDisabled={busy}>{t("submit")}</Button>
      <Button type="button" variant="ghost" onPress={() => setRecover(true)}>
        {t("forgotPassword")}
      </Button>
      <p role="status">{message}</p>
    </Form>
  );
}
