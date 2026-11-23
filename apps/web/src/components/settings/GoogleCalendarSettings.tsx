"use client";

import { confirmAction } from "@/lib/confirm";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import { useAuth } from "@/lib/auth";
import { apiPost, ApiError } from "@/lib/api";

type Connection = { account_email: string | null; last_error: string | null };

const RESULT: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "היומן חובר ✓ — פגישות קרובות שלך יופיעו בו תוך דקה." },
  company_connected: { ok: true, text: "יומן החברה חובר ✓ — כל הפגישות הקרובות יופיעו בו תוך דקה." },
  denied: { ok: false, text: "החיבור בוטל בגוגל." },
  no_refresh: { ok: false, text: "גוגל לא נתן הרשאה קבועה. נסו שוב (ואם צריך, הסירו קודם את הגישה בהגדרות חשבון הגוגל)." },
  error: { ok: false, text: "החיבור נכשל. נסו שוב." },
};

export function GoogleCalendarSettings({ isAdmin = false }: { isAdmin?: boolean }) {
  const { session, membership } = useAuth();
  const params = useSearchParams();
  const result = RESULT[params.get("google") ?? ""];
  const [company, setCompany] = useState<Connection | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!session) return;
    let alive = true;
    supabase
      .from("calendar_connections")
      .select("account_email, last_error")
      .eq("org_id", membership?.orgId ?? "")
      .eq("provider", "google")
      .eq("kind", "company")
      .maybeSingle()
      .then(({ data }) => alive && setCompany(data ?? null));
    return () => {
      alive = false;
    };
  }, [session, membership?.orgId]);

  async function connectCompany() {
    setBusy(true);
    setError("");
    try {
      const { url } = await apiPost<{ url: string }>("/api/integrations/google", { action: "start_company" });
      window.location.href = url;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "החיבור נכשל");
      setBusy(false);
    }
  }

  async function disconnectCompany() {
    if (!(await confirmAction("לנתק את יומן החברה? פגישות חדשות לא יתווספו אליו (מה שכבר נכנס נשאר ביומן)."))) return;
    await apiPost("/api/integrations/google", { action: "disconnect_company" });
    setCompany(null);
  }

  return (
    <section className="mb-10">
      <h2 className="text-base font-semibold mb-1">יומן החברה</h2>
      <p className="text-sm text-neutral-500 mb-3 leading-relaxed">
        יומן גוגל אחד לכולם: כל פגישה שנקבעת במערכת, אצל כל נציג, נכנסת אליו אוטומטית עם שם הנציג, הליד והטלפון, כולל שינוי שעה וביטול. הליד מקבל ממנו
        הזמנה למייל. מחברים פעם אחת, מחשבון הגוגל של החברה. מי שצריך לראות את היומן מקבל גישה אליו בגוגל, בשיתוף היומן.
      </p>
      {result && <p className={`text-sm mb-3 ${result.ok ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}>{result.text}</p>}
      <div>
        {company === undefined ? (
          <p className="text-sm text-neutral-400">בודק…</p>
        ) : company ? (
          <div className="flex items-center gap-3 text-sm">
            <span className="text-emerald-600 dark:text-emerald-400">מחובר ✓</span>
            {company.account_email && (
              <span className="text-neutral-500" dir="ltr">
                {company.account_email}
              </span>
            )}
            {isAdmin && (
              <button onClick={disconnectCompany} className="text-xs text-neutral-400 hover:text-red-500 ms-auto">
                ניתוק
              </button>
            )}
          </div>
        ) : isAdmin ? (
          <button onClick={connectCompany} disabled={busy} className="px-3 py-1.5 text-sm rounded-lg border border-neutral-200 dark:border-neutral-800 disabled:opacity-50">
            {busy ? "מעביר לגוגל…" : "חיבור יומן החברה"}
          </button>
        ) : (
          <p className="text-xs text-amber-600 dark:text-amber-400">רק מנהלים יכולים לחבר את יומן החברה.</p>
        )}
        {company?.last_error && <p className="text-xs text-red-500 mt-2">{company.last_error}</p>}
      </div>
      {error && <p className="text-xs text-red-500 mt-2">{error}</p>}
    </section>
  );
}
