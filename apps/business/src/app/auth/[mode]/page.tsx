import { notFound } from "next/navigation";
import { cookies, headers } from "next/headers";
import { Studio } from "../../studio";
import { PasswordForm } from "../../../../../../packages/staff/password-form";
import { isLocale, localeCookie } from "../../../../../../packages/i18n/src/locales";
export default async function Page({params}:{params:Promise<{mode:string}>}) {
  const {mode} = await params;
  if (mode !== "sign-in" && mode !== "forgot-password") notFound();
  const saved = (await cookies()).get(localeCookie)?.value;
  const preferred = (await headers()).get("accept-language")?.split(",", 1)[0]?.trim();
  const locale = isLocale(saved) ? saved : /^de(?:[-;]|$)/i.test(preferred ?? "") ? "de-AT" : "en";
  return <Studio scene={mode}><PasswordForm key={mode} role="business" initial={mode} locale={locale} /></Studio>;
}
