// The menu is split into work areas; you see one at a time and switch between
// them. Screens that belong to everybody (dashboard, calendar, tasks…) stay in all of them.
export type NavBoard = "sales" | "operations" | "marketing";

export const NAV_BOARDS: { id: NavBoard; label: string }[] = [
  { id: "sales", label: "מכירות" },
  { id: "operations", label: "תפעול" },
  { id: "marketing", label: "שיווק" },
];

const BOARD_OF: Record<string, NavBoard> = {
  "/pipeline": "sales",
  "/contacts": "sales",
  "/inbox": "sales",
  "/my-whatsapp": "sales",
  "/documents": "sales",
  "/automations": "sales",
  "/payments": "operations",
  "/campaigns": "marketing",
  "/forms": "marketing",
};

// The area a menu item / screen belongs to; undefined = shared by all of them.
export function boardOf(href: string): NavBoard | undefined {
  return href.startsWith("/o/") ? "operations" : BOARD_OF[href];
}
