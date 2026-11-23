"use client";

import { useState } from "react";
import { useStore } from "@/lib/store";
import type { MemberRole } from "@/lib/types";

const ROLE_LABELS: Record<MemberRole, string> = {
  owner: "בעלים",
  admin: "מנהל",
  agent: "נציג",
};

// Google Calendar's eleven event colours, in colorId order (1..11).
const GOOGLE_COLORS = [
  { name: "לבנדר", hex: "#7986cb" },
  { name: "ירוק מרווה", hex: "#33b679" },
  { name: "ענבים", hex: "#8e24aa" },
  { name: "פלמינגו", hex: "#e67c73" },
  { name: "בננה", hex: "#f6bf26" },
  { name: "מנדרינה", hex: "#f4511e" },
  { name: "טווס", hex: "#039be5" },
  { name: "גרפיט", hex: "#616161" },
  { name: "אוכמניות", hex: "#3f51b5" },
  { name: "בזיליקום", hex: "#0b8043" },
  { name: "עגבנייה", hex: "#d50000" },
];

export default function TeamPage() {
  const { members, currentMemberId, addMember, updateMemberRole, removeMember, roles, setMemberRoleId, setMemberCalendarColor } = useStore();
  const [showInvite, setShowInvite] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MemberRole>("agent");

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !email.trim()) return;
    await addMember(name.trim(), email.trim(), role);
    setName("");
    setEmail("");
    setRole("agent");
    setShowInvite(false);
  }

  return (
    <div className="p-6 max-w-2xl">
      <div className="flex items-center justify-between mb-1">
        <h1 className="text-xl font-bold">צוות והרשאות</h1>
        <button
          onClick={() => setShowInvite((v) => !v)}
          className="text-sm px-3 py-1.5 rounded-md bg-tint text-white"
        >
          + הזמנת חבר צוות
        </button>
      </div>
      <p className="text-sm text-neutral-500 mb-6">
        מי שהוזמן נכנס למערכת בהרשמה עם אותו אימייל בדיוק, ומצטרף אוטומטית לארגון עם התפקיד שנבחר. אפשר לשייך לו לידים
        כבר לפני שנרשם. תפקיד נציג מגביל פעולות מסוימות (כמו מחיקת לידים או הזדמנויות) גם ברמת מסד הנתונים, לא רק בממשק.
      </p>

      {showInvite && (
        <form onSubmit={handleInvite} className="mb-6 flex flex-wrap items-end gap-2 rounded-2xl bg-white dark:bg-neutral-900 border border-black/[.06] dark:border-white/10 shadow-sm p-3">
          <label className="text-sm">
            <span className="block text-xs text-neutral-500 mb-1">שם</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoFocus
              className="px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
            />
          </label>
          <label className="text-sm">
            <span className="block text-xs text-neutral-500 mb-1">אימייל</span>
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              type="email"
              dir="ltr"
              required
              className="px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
            />
          </label>
          <label className="text-sm">
            <span className="block text-xs text-neutral-500 mb-1">תפקיד</span>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as MemberRole)}
              className="px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
            >
              <option value="admin">מנהל</option>
              <option value="agent">נציג</option>
            </select>
          </label>
          <button type="submit" className="px-3 py-1.5 text-sm rounded-lg border border-neutral-200 dark:border-neutral-800">
            שליחת הזמנה
          </button>
        </form>
      )}

      <ul className="space-y-2">
        {members.map((m) => (
          <li
            key={m.id}
            className="flex items-center justify-between rounded-2xl bg-white dark:bg-neutral-900 border border-black/[.06] dark:border-white/10 shadow-sm px-4 py-3"
          >
            <div>
              <p className="font-medium text-sm">
                {m.name}
                {m.id === currentMemberId && (
                  <span className="ms-2 text-xs px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-500">
                    זה אתה
                  </span>
                )}
                {m.status === "invited" && (
                  <span className="ms-2 text-xs px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-400">
                    ממתין להצטרפות
                  </span>
                )}
              </p>
              <p className="text-xs text-neutral-500" dir="ltr">
                {m.email}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <select
                value={m.role}
                onChange={(e) => updateMemberRole(m.id, e.target.value as MemberRole)}
                disabled={m.role === "owner"}
                className="text-sm bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-md px-2 py-1"
              >
                <option value="owner">בעלים</option>
                <option value="admin">מנהל</option>
                <option value="agent">נציג</option>
              </select>
              {m.status === "active" && (
                <label className="flex items-center gap-1.5" title="צבע הפגישות של החבר ביומן החברה בגוגל">
                  <span className="w-3 h-3 rounded-full border border-black/10" style={{ background: m.calendarColor ? GOOGLE_COLORS[m.calendarColor - 1].hex : "transparent" }} />
                  <select
                    value={m.calendarColor ?? ""}
                    onChange={(e) => setMemberCalendarColor(m.id, e.target.value ? Number(e.target.value) : null)}
                    className="text-sm bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-md px-2 py-1"
                  >
                    <option value="">צבע ביומן: ברירת מחדל</option>
                    {GOOGLE_COLORS.map((c, i) => (
                      <option key={c.name} value={i + 1}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {m.role === "agent" && roles.length > 0 && (
                <select
                  value={m.roleId ?? ""}
                  onChange={(e) => setMemberRoleId(m.id, e.target.value || null)}
                  title="מה הנציג רואה (מוגדר בהגדרות ← תפקידים והרשאות)"
                  className="text-sm bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-md px-2 py-1"
                >
                  <option value="">גישה מלאה</option>
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              )}
              {m.role !== "owner" && m.id !== currentMemberId && (
                <button onClick={() => removeMember(m.id)} className="text-xs text-neutral-400 hover:text-red-500">
                  הסרה
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
