"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AuthProvider, useAuth } from "@/lib/auth";
import { StoreProvider } from "@/lib/store";
import { CONSENT_PATH, nextAfterLogin } from "@/lib/oauthClients";
import { AppShell } from "./AppShell";

function Gate({ children }: { children: React.ReactNode }) {
  const { loading, session, membership, refreshMembership, signOut } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const isLoginPage = pathname === "/login";
  // Pages for leads and the public (booking, legal pages Meta links to): no login, no app chrome.
  const isPublicPage = pathname.startsWith("/book/") || pathname.startsWith("/d/") || pathname.startsWith("/s/") || pathname === "/privacy" || pathname === "/data-deletion";

  // Connecting Claude: needs a signed-in member, but not the app around it.
  const isConsentPage = pathname === CONSENT_PATH;

  useEffect(() => {
    if (loading || isPublicPage) return;
    if (!session && !isLoginPage) router.replace(isConsentPage ? `/login?next=${encodeURIComponent(CONSENT_PATH + window.location.search)}` : "/login");
    if (session && isLoginPage) router.replace(nextAfterLogin(window.location.search) ?? "/");
  }, [loading, session, isLoginPage, isPublicPage, isConsentPage, router]);

  if (isLoginPage || isPublicPage) return <>{children}</>;

  if (loading || !session) {
    return <div className="min-h-screen flex items-center justify-center text-sm text-neutral-400">טוען…</div>;
  }

  if (isConsentPage) return <>{children}</>;

  if (!membership) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 text-center">
        <div className="max-w-sm">
          <p className="text-sm text-neutral-500">
            המשתמש שלך מחובר אבל עדיין לא משויך לאף ארגון במערכת. מנהל המערכת צריך להוסיף אותך לארגון כדי
            שתוכל להמשיך.
          </p>
          <p className="text-xs text-neutral-400 mt-3">
            אם כבר הוזמנת — נסה שוב, ואם זה לא עוזר התנתק והתחבר מחדש עם אותו אימייל וסיסמה.
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <button
              type="button"
              onClick={() => void refreshMembership()}
              className="px-3 py-1.5 text-sm rounded-md bg-tint text-white"
            >
              נסה שוב
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="px-3 py-1.5 text-sm rounded-md border border-neutral-200 dark:border-neutral-800"
            >
              התנתקות
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <StoreProvider orgId={membership.orgId} userId={session.user.id}>
      <AppShell>{children}</AppShell>
    </StoreProvider>
  );
}

export function AuthGate({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <Gate>{children}</Gate>
    </AuthProvider>
  );
}
