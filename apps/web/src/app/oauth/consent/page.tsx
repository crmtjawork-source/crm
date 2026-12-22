"use client";

import { useEffect, useState } from "react";
import type { OAuthAuthorizationDetails } from "@supabase/supabase-js";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabaseClient";
import { trustedRedirect } from "@/lib/oauthClients";

type State = { kind: "loading" } | { kind: "ask"; details: OAuthAuthorizationDetails } | { kind: "blocked"; host: string } | { kind: "error"; message: string } | { kind: "done" };

// The "allow Claude to use your CRM?" screen. Claude sends the member to Supabase Auth, which sends them here with an
// authorization_id; approving returns them to Claude. (Not signed in → AuthGate goes through /login and back.)
export default function OAuthConsentPage() {
  const { session, membership, signOut } = useAuth();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const show = (s: State) => !cancelled && setState(s);
    void (async () => {
      const id = new URLSearchParams(window.location.search).get("authorization_id");
      if (!id) return show({ kind: "error", message: "הקישור לא מלא. התחילו שוב את החיבור מתוך Claude." });
      const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
      if (cancelled) return;
      if (error || !data) return show({ kind: "error", message: "הבקשה פגה או לא תקינה. התחילו שוב את החיבור מתוך Claude." });
      // Already approved before: the answer is a ready address to go back to.
      const back = "redirect_url" in data ? data.redirect_url : data.redirect_uri;
      const target = trustedRedirect(back);
      if (!target.ok) return show({ kind: "blocked", host: target.host });
      if ("redirect_url" in data) {
        show({ kind: "done" });
        window.location.assign(data.redirect_url);
        return;
      }
      show({ kind: "ask", details: data });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function decide(details: OAuthAuthorizationDetails, allow: boolean) {
    setBusy(true);
    const api = supabase.auth.oauth;
    const opts = { skipBrowserRedirect: true };
    const { data, error } = allow ? await api.approveAuthorization(details.authorization_id, opts) : await api.denyAuthorization(details.authorization_id, opts);
    if (error || !data || !trustedRedirect(data.redirect_url).ok) {
      setBusy(false);
      setState({ kind: "error", message: "החיבור לא הושלם. התחילו שוב מתוך Claude." });
      return;
    }
    setState({ kind: "done" });
    window.location.assign(data.redirect_url);
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <h1 className="text-xl font-bold mb-1">חיבור ל-CRM</h1>
        {state.kind === "loading" && <p className="text-sm text-neutral-500">טוען…</p>}
        {state.kind === "done" && <p className="text-sm text-neutral-500">חוזרים אל Claude…</p>}
        {state.kind === "error" && <p className="text-sm text-red-500">{state.message}</p>}
        {state.kind === "blocked" && (
          <p className="text-sm text-red-500">
            החיבור נחסם: הבקשה הגיעה מ-<span dir="ltr">{state.host}</span>, שלא נמצא ברשימת האפליקציות המאושרות.
          </p>
        )}
        {state.kind === "ask" && !membership && <p className="text-sm text-red-500">המשתמש לא משויך לארגון ב-CRM, ולכן אין מה לחבר.</p>}
        {state.kind === "ask" && membership && (
          <Ask details={state.details} email={session?.user.email ?? ""} busy={busy} onDecide={(allow) => void decide(state.details, allow)} onSwitch={() => void signOut()} />
        )}
      </div>
    </div>
  );
}

function Ask({ details, email, busy, onDecide, onSwitch }: { details: OAuthAuthorizationDetails; email: string; busy: boolean; onDecide: (allow: boolean) => void; onSwitch: () => void }) {
  const target = trustedRedirect(details.redirect_uri);
  return (
    <>
      <p className="text-sm text-neutral-500 mb-4">
        <b className="text-neutral-900 dark:text-neutral-100">{details.client.name || "אפליקציה"}</b> מבקשת לעבוד ב-CRM בשמך.
      </p>
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 text-sm space-y-3">
        <div>
          <p className="font-medium mb-1">מה יתאפשר</p>
          <ul className="list-disc ps-5 space-y-1 text-neutral-600 dark:text-neutral-300">
            <li>לקרוא לידים, הערות, משימות וטבלאות שמותר לך לראות</li>
            <li>להוסיף הערות, וליצור ולעדכן לידים, משימות ורשומות בשמך</li>
          </ul>
        </div>
        <p className="text-neutral-500">בלי מחיקות ובלי שליחת הודעות ללקוחות. אפשר לנתק בכל רגע בהגדרות ← חיבור Claude.</p>
        <p className="text-xs text-neutral-400">
          התשובה תחזור אל <span dir="ltr">{target.local ? `${target.host} (המחשב הזה)` : target.host}</span>
        </p>
      </div>
      {target.local && <p className="mt-3 text-xs text-amber-700 dark:text-amber-400">אשרו רק אם התחלתם עכשיו את החיבור בעצמכם מהמחשב הזה.</p>}
      <div className="mt-4 flex gap-2">
        <button type="button" disabled={busy} onClick={() => onDecide(true)} className="flex-1 px-4 py-2 rounded-md bg-tint text-white text-sm font-medium disabled:opacity-50">
          {busy ? "מחבר…" : "אישור"}
        </button>
        <button type="button" disabled={busy} onClick={() => onDecide(false)} className="flex-1 px-4 py-2 rounded-md border border-neutral-200 dark:border-neutral-800 text-sm disabled:opacity-50">
          ביטול
        </button>
      </div>
      <p className="mt-4 text-xs text-neutral-500">
        מחובר בתור <span dir="ltr">{email}</span>.{" "}
        <button type="button" onClick={onSwitch} className="underline">
          זה לא אני
        </button>
      </p>
    </>
  );
}
