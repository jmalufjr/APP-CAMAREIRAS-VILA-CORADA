"use client";

import { useState } from "react";
import { gestaoPath } from "@/gestao/lib/base-path";

export function LoginForm() {
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  return <form action={gestaoPath("/api/auth/login")} method="post" className="loginForm" onSubmit={() => setSubmitting(true)}>
    <label>Usuário<input name="username" autoComplete="username" required readOnly={submitting} /></label>
    <label className="loginPasswordField"><span>Senha</span><div className="loginPasswordControl"><input name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" required readOnly={submitting} /><button aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"} aria-pressed={showPassword} disabled={submitting} onClick={() => setShowPassword((visible) => !visible)} type="button">{showPassword ? <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A10.7 10.7 0 0 1 12 4.9c5.3 0 8.8 4.2 9.7 6.1a2.2 2.2 0 0 1 0 2c-.4.8-1.2 1.9-2.4 2.9M6.2 6.2C3.9 7.7 2.5 10.1 2.3 11a2.2 2.2 0 0 0 0 2c1 2 4.4 6.1 9.7 6.1 1.4 0 2.7-.3 3.8-.8"/><path d="M14.1 14.1 9.9 9.9"/></svg> : <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M2.3 12c1-2 4.4-6.1 9.7-6.1s8.8 4.1 9.7 6.1a2.2 2.2 0 0 1 0 2c-1 2-4.4 6.1-9.7 6.1S3.2 16 2.3 14a2.2 2.2 0 0 1 0-2Z"/><circle cx="12" cy="13" r="3"/></svg>}</button></div></label>
    <button className="btn" type="submit" disabled={submitting} aria-busy={submitting}>
      {submitting ? "Entrando…" : "Entrar"}
    </button>
  </form>;
}
