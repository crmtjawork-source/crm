"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { OAuthGrant } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabaseClient";
import { confirmAction } from "@/lib/confirm";
import { CopyButton } from "@/components/CopyButton";

const noopSubscribe = () => () => {};

// Each member connects Claude to the CRM with their own login, and sees and disconnects what they connected.
export function ClaudeSettings() {
  const origin = useSyncExternalStore(noopSubscribe, () => window.location.origin, () => "");
  const [grants, setGrants] = useState<OAuthGrant[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [msg, setMsg] = useState("");
  const url = `${origin}/api/mcp`;

  const load = useCallback(async () => {
    const { data, error } = await supabase.auth.oauth.listGrants();
    setUnavailable(!!error);
    setGrants(data ?? []);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function disconnect(g: OAuthGrant) {
    if (!(await confirmAction(`לנתק את ${g.client.name || "האפליקציה"} מה-CRM? היא תפסיק לעבוד מיד.`))) return;
    const { error } = await supabase.auth.oauth.revokeGrant({ clientId: g.client.id });
    setMsg(error ? "הניתוק נכשל, נסו שוב" : "נותק");
    await load();
  }

  return (
    <div className="max-w-xl space-y-6">
      <div>
        <h2 className="text-base font-semibold">חיבור Claude</h2>
        <p className="text-sm text-neutral-500 mt-1">Claude יוכל לחפש לידים, לסכם הערות וליצור משימות בשמך. הוא רואה ומשנה רק מה שהתפקיד שלך מאפשר.</p>
      </div>
      <ol className="list-decimal ps-5 space-y-2 text-sm">
        <li>
          פותחים ב-Claude את{" "}
          <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer" className="underline">
            עמוד המחברים
          </a>{" "}
          ובוחרים <span dir="ltr">Add custom connector</span>.
        </li>
        <li>
          מדביקים את הכתובת:
          <span className="mt-1 flex items-center gap-2">
            <code dir="ltr" className="flex-1 min-w-0 truncate px-2 py-1.5 text-xs rounded-lg bg-neutral-100 dark:bg-neutral-900">
              {url}
            </code>
            <CopyButton text={url} />
          </span>
        </li>
        <li>לוחצים על התחברות, נכנסים עם המשתמש של ה-CRM ומאשרים.</li>
      </ol>
      <div>
        <h3 className="text-sm font-semibold mb-2">מה מחובר לחשבון שלך</h3>
        {grants === null ? (
          <p className="text-sm text-neutral-500">טוען…</p>
        ) : unavailable ? (
          <p className="text-sm text-neutral-500">החיבור האישי עוד לא הופעל במערכת.</p>
        ) : grants.length === 0 ? (
          <p className="text-sm text-neutral-500">עדיין לא חיברת כלום.</p>
        ) : (
          <ul className="space-y-2">
            {grants.map((g) => (
              <li key={g.client.id} className="flex items-center gap-3 text-sm rounded-lg border border-neutral-200 dark:border-neutral-800 px-3 py-2">
                <span className="flex-1 min-w-0 truncate">{g.client.name || "אפליקציה"}</span>
                <span className="text-xs text-neutral-500">{new Date(g.granted_at).toLocaleDateString("he-IL")}</span>
                <button type="button" onClick={() => void disconnect(g)} className="text-red-500">
                  ניתוק
                </button>
              </li>
            ))}
          </ul>
        )}
        {msg && <p className="mt-2 text-sm text-neutral-500">{msg}</p>}
      </div>
    </div>
  );
}
