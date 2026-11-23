"use client";

import { useState } from "react";
import { Switch } from "@/components/ui/Switch";
import WhatsAppHealthPanel from "@/components/automations/WhatsAppHealthPanel";
import { useStore } from "@/lib/store";
import type { Automation, AutomationStep, AutomationStepType, AutomationTriggerType, Channel, MessageTemplate, ObjectType } from "@/lib/types";

const TRIGGER_LABELS: Record<AutomationTriggerType, string> = {
  new_contact: "ליד חדש נוצר",
  stage_change: "הזדמנות עברה לשלב",
  tag_added: "תגית נוספה",
  appointment_booked: "ליד קבע שיחה בקישור האישי",
  status_changed: "סטטוס ליד השתנה",
  document_viewed: "ליד פתח הצעה / הסכם (בפעם הראשונה)",
  document_signed: "ליד חתם על הצעה / הסכם",
  record_created: "רשומה חדשה נוצרה (לקוח, נכס…)",
  record_stage_changed: "רשומה עברה שלב",
  record_field_changed: "שדה ברשומה השתנה",
  payment_due: "תזכורת תשלום (לפני מועד תשלום בלוח התשלומים)",
};

const RECORD_TRIGGERS: AutomationTriggerType[] = ["record_created", "record_stage_changed", "record_field_changed"];

const STEP_LABELS: Record<AutomationStepType, string> = {
  send_message: "שליחת הודעת וואטסאפ",
  wait: "המתנה",
  set_status: "שינוי סטטוס ליד",
  move_stage: "העברה לשלב בפייפליין",
  set_owner: "שינוי בעל הליד",
  create_task: "יצירת משימה",
  notify: "התראה לצוות",
  add_tag: "הוספת תגית",
  update_field: "עדכון שדה ברשומה",
};

const FALLBACK_LABELS: Record<string, string> = {
  hold: "להמתין לחיבור ולשלוח אוטומטית",
  task: "משימה לבעל הליד לשלוח ידנית",
  notify: "התראה לבעל הליד",
  email: "אימייל לליד",
  skip: "לדלג",
};

const STEP_ICONS: Record<AutomationStepType, string> = {
  send_message: "💬",
  wait: "⏱",
  set_status: "🔄",
  move_stage: "➡️",
  set_owner: "👤",
  create_task: "✅",
  notify: "🔔",
  add_tag: "🏷",
  update_field: "✏️",
};


const inputClass = "px-2 py-1.5 text-sm rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent";

export default function AutomationsPage() {
  const { automations, pipelines, leadStatuses, objectTypes, addAutomation, updateAutomation, deleteAutomation } = useStore();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [triggerType, setTriggerType] = useState<AutomationTriggerType>("new_contact");
  const [pipelineId, setPipelineId] = useState(pipelines[0]?.id ?? "");
  const [stageId, setStageId] = useState("");
  const [tag, setTag] = useState("");
  const [onlyMetaLeads, setOnlyMetaLeads] = useState(false);
  const [status, setStatus] = useState("");
  const [objectTypeId, setObjectTypeId] = useState(objectTypes[0]?.id ?? "");
  const [recordField, setRecordField] = useState("");
  const [recordValue, setRecordValue] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const objectType = objectTypes.find((t) => t.id === objectTypeId) ?? objectTypes[0];
  const stageFieldDef = objectType?.fields.find((f) => f.key === objectType.stageField);
  const watchedField = objectType?.fields.find((f) => f.key === recordField);

  const selectedPipeline = pipelines.find((p) => p.id === pipelineId);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const trigger: Automation["trigger"] =
      triggerType === "stage_change"
        ? { type: "stage_change", pipelineId, stageId: stageId || undefined }
        : triggerType === "tag_added"
        ? { type: "tag_added", tag: tag.trim() || undefined }
        : triggerType === "appointment_booked"
        ? { type: "appointment_booked" }
        : triggerType === "status_changed"
        ? { type: "status_changed", status: status || undefined }
        : triggerType === "payment_due"
        ? { type: "payment_due", value: recordValue.trim() || undefined }
        : triggerType === "record_created"
        ? { type: "record_created", objectTypeId: objectType?.id }
        : triggerType === "record_stage_changed"
        ? { type: "record_stage_changed", objectTypeId: objectType?.id, value: recordValue || undefined }
        : triggerType === "record_field_changed"
        ? { type: "record_field_changed", objectTypeId: objectType?.id, field: recordField || undefined, value: recordValue || undefined }
        : { type: "new_contact", source: onlyMetaLeads ? "meta_lead_ads" : undefined };
    if (RECORD_TRIGGERS.includes(triggerType) && !objectType) return;
    if (triggerType === "record_field_changed" && !recordField) return;
    const automation = await addAutomation({ name: name.trim(), trigger });
    setName("");
    setCreating(false);
    setExpandedId(automation.id);
    setTimeout(() => document.getElementById(`auto-${automation.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }

  return (
    <div className="p-6 max-w-2xl">
      <div className="flex items-center justify-between mb-1">
        <h1 className="text-xl font-bold">אוטומציות</h1>
        <button
          onClick={() => setCreating((v) => !v)}
          className="text-sm px-3 py-1.5 rounded-md bg-tint text-white"
        >
          + אוטומציה חדשה
        </button>
      </div>
      <div className="text-sm text-neutral-500 mb-6 leading-relaxed space-y-1">
        <p>
          אוטומציה = <b>מתי</b> (טריגר) + <b>מה לעשות</b> (פעולות לפי הסדר). יוצרים עם שם וטריגר, ואז מוסיפים פעולות: הודעת וואטסאפ, המתנה,
          שינוי סטטוס או שלב, משימה, התראה לצוות ועוד.
        </p>
        <p className="text-xs">
          בטקסטים אפשר לשלב {"{{first_name}}"}, {"{{name}}"}, {"{{field:שם שדה}}"}
          {objectTypes.length > 0 && <>, ובאוטומציות על טבלאות גם {"{{record_title}}"} ו-{"{{record:שם שדה}}"}</>}.
        </p>
      </div>

      <WhatsAppHealthPanel />

      {creating && (
        <form onSubmit={handleCreate} className="mb-6 space-y-3 rounded-2xl bg-white dark:bg-neutral-900 border border-black/[.06] dark:border-white/10 shadow-sm p-4">
          <label className="block text-sm">
            <span className="block text-xs text-neutral-500 mb-1">שם האוטומציה</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoFocus
              className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
            />
          </label>
          <label className="block text-sm">
            <span className="block text-xs text-neutral-500 mb-1">טריגר — מתי להפעיל</span>
            <select
              value={triggerType}
              onChange={(e) => setTriggerType(e.target.value as AutomationTriggerType)}
              className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
            >
              {Object.entries(TRIGGER_LABELS)
                .filter(([v]) => objectTypes.length > 0 || !RECORD_TRIGGERS.includes(v as AutomationTriggerType))
                .map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
            </select>
          </label>
          {RECORD_TRIGGERS.includes(triggerType) && (
            <div className="space-y-2">
              <label className="block text-sm">
                <span className="block text-xs text-neutral-500 mb-1">טבלה</span>
                <select
                  value={objectType?.id ?? ""}
                  onChange={(e) => {
                    setObjectTypeId(e.target.value);
                    setRecordField("");
                    setRecordValue("");
                  }}
                  className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
                >
                  {objectTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.icon} {t.name}
                    </option>
                  ))}
                </select>
              </label>
              {triggerType === "record_stage_changed" &&
                (stageFieldDef ? (
                  <label className="block text-sm">
                    <span className="block text-xs text-neutral-500 mb-1">לשלב</span>
                    <select value={recordValue} onChange={(e) => setRecordValue(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent">
                      <option value="">כל מעבר שלב</option>
                      {stageFieldDef.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <p className="text-xs text-amber-600 dark:text-amber-400">לטבלה הזו לא הוגדר שדה שלבים (הגדרות ← אובייקטים ושדות).</p>
                ))}
              {triggerType === "record_field_changed" && objectType && (
                <div className="flex gap-2">
                  <label className="text-sm flex-1">
                    <span className="block text-xs text-neutral-500 mb-1">שדה</span>
                    <select
                      value={recordField}
                      onChange={(e) => {
                        setRecordField(e.target.value);
                        setRecordValue("");
                      }}
                      required
                      className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
                    >
                      <option value="">בחירה…</option>
                      {objectType.fields.map((f) => (
                        <option key={f.id} value={f.key}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm flex-1">
                    <span className="block text-xs text-neutral-500 mb-1">כשהערך הופך ל־ (ריק = כל שינוי)</span>
                    {watchedField?.type === "select" ? (
                      <select value={recordValue} onChange={(e) => setRecordValue(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent">
                        <option value="">כל שינוי</option>
                        {watchedField.options.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input value={recordValue} onChange={(e) => setRecordValue(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent" />
                    )}
                  </label>
                </div>
              )}
            </div>
          )}
          {triggerType === "stage_change" && (
            <div className="flex gap-2">
              <label className="text-sm flex-1">
                <span className="block text-xs text-neutral-500 mb-1">פייפליין</span>
                <select
                  value={pipelineId}
                  onChange={(e) => {
                    setPipelineId(e.target.value);
                    setStageId("");
                  }}
                  className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
                >
                  {pipelines.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm flex-1">
                <span className="block text-xs text-neutral-500 mb-1">שלב (ריק = כל שלב)</span>
                <select
                  value={stageId}
                  onChange={(e) => setStageId(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
                >
                  <option value="">כל שלב</option>
                  {selectedPipeline?.stages.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {triggerType === "new_contact" && (
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={onlyMetaLeads} onChange={(v) => setOnlyMetaLeads(v)} />
              רק לידים מטפסי פייסבוק / אינסטגרם (לא לידים שנוספו ידנית או מיובאים)
            </label>
          )}
          {triggerType === "status_changed" && (
            <label className="block text-sm">
              <span className="block text-xs text-neutral-500 mb-1">כשהסטטוס משתנה ל־</span>
              <select value={status} onChange={(e) => setStatus(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent">
                <option value="">כל שינוי סטטוס</option>
                {leadStatuses.map((st) => (
                  <option key={st.id} value={st.name}>
                    {st.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {triggerType === "payment_due" && (
            <label className="block text-sm">
              <span className="block text-xs text-neutral-500 mb-1">כמה ימים לפני התשלום (ריק = כל תזכורת; 0 = ביום התשלום)</span>
              <input type="number" min={0} value={recordValue} onChange={(e) => setRecordValue(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent" />
              <span className="block text-xs text-neutral-400 mt-1">בטקסטים אפשר {"{{payment_description}} {{payment_amount}} {{payment_date}} {{payment_days}}"}</span>
            </label>
          )}
          {triggerType === "tag_added" && (
            <label className="block text-sm">
              <span className="block text-xs text-neutral-500 mb-1">תגית (ריק = כל תגית)</span>
              <input
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
              />
            </label>
          )}
          <div className="flex gap-2">
            <button type="submit" className="px-3 py-1.5 text-sm rounded-md bg-tint text-white">
              יצירה
            </button>
            <button type="button" onClick={() => setCreating(false)} className="px-3 py-1.5 text-sm text-neutral-400">
              ביטול
            </button>
          </div>
        </form>
      )}

      <MeetingRemindersCard />

      <ul className="space-y-2">
        {[...automations].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((a) => (
          <AutomationRow
            key={a.id}
            automation={a}
            expanded={expandedId === a.id}
            onToggle={() => setExpandedId(expandedId === a.id ? null : a.id)}
            onToggleActive={() => updateAutomation(a.id, { active: !a.active })}
            onToggleStopOnReply={() => updateAutomation(a.id, { stopOnReply: !a.stopOnReply })}
            onToggleConfirm={() => updateAutomation(a.id, { confirmBeforeSend: !a.confirmBeforeSend })}
            onDelete={() => deleteAutomation(a.id)}
          />
        ))}
        {automations.length === 0 && <p className="text-sm text-neutral-400">אין עדיין אוטומציות.</p>}
      </ul>
    </div>
  );
}

function triggerSummary(automation: Automation, pipelines: ReturnType<typeof useStore>["pipelines"], objectTypes: ObjectType[]): string {
  const t = automation.trigger;
  if (RECORD_TRIGGERS.includes(t.type)) {
    const type = objectTypes.find((x) => x.id === t.objectTypeId);
    const where = type ? ` — ${type.icon ?? ""} ${type.name}` : "";
    if (t.type === "record_created") return `${TRIGGER_LABELS.record_created}${where}`;
    const field = type?.fields.find((f) => f.key === (t.type === "record_stage_changed" ? type.stageField : t.field));
    const value = t.value ? field?.options.find((o) => o.value === t.value)?.label ?? t.value : "";
    if (t.type === "record_stage_changed") return `${TRIGGER_LABELS.record_stage_changed}${where}${value ? ` ל"${value}"` : ""}`;
    return `${TRIGGER_LABELS.record_field_changed}${where}: ${field?.label ?? "?"}${value ? ` = "${value}"` : ""}`;
  }
  if (t.type === "new_contact") return t.source === "meta_lead_ads" ? `${TRIGGER_LABELS.new_contact} — מטפסי מטא בלבד` : TRIGGER_LABELS.new_contact;
  if (t.type === "appointment_booked") return TRIGGER_LABELS.appointment_booked;
  if (t.type === "payment_due") return `${TRIGGER_LABELS.payment_due}${t.value ? ` — ${t.value} ימים לפני` : ""}`;
  if (t.type === "status_changed") return `${TRIGGER_LABELS.status_changed}${t.status ? ` ל"${t.status}"` : ""}`;
  if (t.type === "stage_change") {
    const pipeline = pipelines.find((p) => p.id === t.pipelineId);
    const stage = pipeline?.stages.find((s) => s.id === t.stageId);
    return `${TRIGGER_LABELS.stage_change}${pipeline ? ` — ${pipeline.name}` : ""}${stage ? ` / ${stage.name}` : ""}`;
  }
  return `${TRIGGER_LABELS.tag_added}${t.tag ? ` — "${t.tag}"` : ""}`;
}

function stepSummary(step: AutomationStep, channels: Channel[], templates: MessageTemplate[]): string {
  switch (step.type) {
    case "send_message": {
      const channel = channels.find((c) => c.id === step.channelId);
      const from0 = step.sender === "owner" ? " · מהוואטסאפ של בעל הליד" : ` · מ${channel ? channel.name : "מספר ברירת המחדל"}`;
      const via = step.channelMode === "auto" ? ` · ערוץ אוטומטי (אם וואטסאפ מנותק: ${FALLBACK_LABELS[step.fallback ?? ""] ?? "ברירת מחדל של העסק"})` : step.channelMode === "whatsapp" ? " · וואטסאפ בלבד (ממתין לחיבור)" : "";
      const from = from0 + via;
      if (step.messageTemplateId) return `: "${templates.find((t) => t.id === step.messageTemplateId)?.name ?? "הודעה מוכנה"}"${from}`;
      if (step.templateName) {
        const params = step.templateParams?.length ? ` (${step.templateParams.join(", ")})` : "";
        const button = step.templateButtonParam ? ` · קישור: ${step.templateButtonParam}` : "";
        return `: תבנית "${step.templateName}"${params}${button}${from}`;
      }
      return `: "${step.message ?? ""}"${from}`;
    }
    case "wait":
      return `: ${step.waitMinutes} דק'`;
    case "add_tag":
      return `: "${step.tag}"`;
    case "notify":
      return `: "${step.notifyText}"`;
    case "create_task":
      return `: "${step.taskTitle}"${step.taskDueDays != null ? ` · יעד בעוד ${step.taskDueDays} ימים` : ""}`;
    case "update_field":
      return `: ${step.fieldKey} ← ${step.fieldValue ?? ""}`;
    case "set_status":
      return `: "${step.fieldValue ?? ""}"`;
    case "set_owner":
      return `: ${step.fieldValue || "ללא בעלים"}`;
    case "move_stage":
      return "";
  }
}

function AutomationRow({
  automation,
  expanded,
  onToggle,
  onToggleActive,
  onToggleStopOnReply,
  onToggleConfirm,
  onDelete,
}: {
  automation: Automation;
  expanded: boolean;
  onToggle: () => void;
  onToggleActive: () => void;
  onToggleStopOnReply: () => void;
  onToggleConfirm: () => void;
  onDelete: () => void;
}) {
  const { pipelines, channels, automationRuns, messageTemplates, objectTypes, leadStatuses, members, addAutomationStep, removeAutomationStep } = useStore();
  const [actionValue, setActionValue] = useState("");
  const recordType = RECORD_TRIGGERS.includes(automation.trigger.type) ? objectTypes.find((t) => t.id === automation.trigger.objectTypeId) : undefined;
  const [fieldKey, setFieldKey] = useState("");
  const [fieldValue, setFieldValue] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDays, setTaskDays] = useState("1");
  const updateTarget = recordType?.fields.find((f) => f.key === fieldKey);
  const [stepType, setStepType] = useState<AutomationStepType>("send_message");
  const [stepValue, setStepValue] = useState("");
  const [waitMinutes, setWaitMinutes] = useState("60");
  const [channelId, setChannelId] = useState("");
  const [channelMode, setChannelMode] = useState<"" | "whatsapp" | "auto">("");
  const [fallback, setFallback] = useState<"" | "hold" | "task" | "notify" | "email" | "skip">("");
  const [messageMode, setMessageMode] = useState<"saved" | "template" | "text">("saved");
  const [savedTemplateId, setSavedTemplateId] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [templateLanguage, setTemplateLanguage] = useState("he");
  const [templateParams, setTemplateParams] = useState("");
  const [templateButtonParam, setTemplateButtonParam] = useState("");
  const runs = automationRuns.filter((r) => r.automationId === automation.id);
  const waitingCount = runs.filter((r) => r.status === "waiting").length;
  const activeChannels = channels.filter((c) => c.active);

  function handleAddStep(e: React.FormEvent) {
    e.preventDefault();
    if (stepType === "wait") {
      addAutomationStep(automation.id, { type: "wait", waitMinutes: Number(waitMinutes) || 0 });
    } else if (stepType === "send_message") {
      const owner = channelId === "__owner__";
      const sendFrom = {
        ...(owner ? { sender: "owner" as const } : { channelId: channelId || undefined }),
        ...(channelMode ? { channelMode } : {}),
        ...(fallback ? { fallback } : {}),
      };
      if (messageMode === "saved") {
        if (!savedTemplateId) return;
        addAutomationStep(automation.id, { type: "send_message", ...sendFrom, messageTemplateId: savedTemplateId });
        setSavedTemplateId("");
      } else if (messageMode === "template") {
        if (!templateName.trim()) return;
        addAutomationStep(automation.id, {
          type: "send_message",
          ...sendFrom,
          templateName: templateName.trim(),
          templateLanguage: templateLanguage.trim() || "he",
          templateParams: templateParams
            .split("|")
            .map((p) => p.trim())
            .filter(Boolean),
          templateButtonParam: templateButtonParam.trim() || undefined,
        });
        setTemplateName("");
        setTemplateParams("");
        setTemplateButtonParam("");
      } else {
        if (!stepValue.trim()) return;
        addAutomationStep(automation.id, { type: "send_message", ...sendFrom, message: stepValue.trim() });
      }
    } else if (stepType === "add_tag") {
      if (!stepValue.trim()) return;
      addAutomationStep(automation.id, { type: "add_tag", tag: stepValue.trim() });
    } else if (stepType === "notify") {
      if (!stepValue.trim()) return;
      addAutomationStep(automation.id, { type: "notify", notifyText: stepValue.trim() });
    } else if (stepType === "create_task") {
      if (!taskTitle.trim()) return;
      addAutomationStep(automation.id, { type: "create_task", taskTitle: taskTitle.trim(), taskDueDays: taskDays === "" ? undefined : Number(taskDays) });
      setTaskTitle("");
    } else if (stepType === "set_status" || stepType === "move_stage") {
      if (!actionValue) return;
      addAutomationStep(automation.id, { type: stepType, fieldValue: actionValue });
      setActionValue("");
    } else if (stepType === "set_owner") {
      addAutomationStep(automation.id, { type: "set_owner", fieldValue: actionValue });
      setActionValue("");
    } else if (stepType === "update_field") {
      if (!fieldKey) return;
      addAutomationStep(automation.id, { type: "update_field", fieldKey, fieldValue });
      setFieldKey("");
      setFieldValue("");
    }
    setStepValue("");
  }

  return (
    <li id={`auto-${automation.id}`} className={`border rounded-lg p-4 scroll-mt-16 ${expanded ? "border-neutral-400 dark:border-neutral-600" : "border-neutral-200 dark:border-neutral-800"}`}>
      <div className="flex items-center justify-between">
        <button onClick={onToggle} className="text-start flex-1">
          <p className="font-medium text-sm">{automation.name}</p>
          <p className="text-xs text-neutral-500">
            {triggerSummary(automation, pipelines, objectTypes)} · {automation.steps.length} צעדים · {runs.length} הפעלות
            {waitingCount > 0 && ` · ${waitingCount} ממתינות להמשך`}
          </p>
        </button>
        <div className="flex items-center gap-3 text-xs shrink-0">
          {(automation.trigger.type === "status_changed" || automation.trigger.type === "stage_change") && (
            <label className="flex items-center gap-1" title="כשאתה מעביר ליד לסטטוס או לשלב, ההודעה נפתחת מוכנה לקריאה, עריכה ושליחה. כבוי: ההודעה יוצאת מיד, בלי לשאול">
              <Switch checked={automation.confirmBeforeSend} onChange={() => onToggleConfirm()} />
              אישור לפני שליחה
            </label>
          )}
          <label className="flex items-center gap-1" title="ליד שעונה בוואטסאפ יוצא מהרצף ולא יקבל את ההודעות הבאות">
            <Switch checked={automation.stopOnReply} onChange={() => onToggleStopOnReply()} />
            עצירה כשהליד עונה
          </label>
          <label className="flex items-center gap-1">
            <Switch checked={automation.active} onChange={() => onToggleActive()} />
            פעיל
          </label>
          <button onClick={onDelete} className="text-neutral-400 hover:text-red-500">
            מחיקה
          </button>
        </div>
      </div>

      {expanded && (
        <div className="mt-4 border-t border-neutral-200 dark:border-neutral-800 pt-3">
          <ol className="space-y-2 mb-3">
            {automation.steps.map((step, i) => (
              <li key={step.id} className="flex items-center justify-between gap-2 text-sm bg-neutral-50 dark:bg-neutral-900 rounded-md px-3 py-2">
                <span>
                  {i + 1}. {STEP_ICONS[step.type]} {STEP_LABELS[step.type]}
                  {step.type === "move_stage" && `: "${pipelines.flatMap((p) => p.stages).find((st) => st.id === step.fieldValue)?.name ?? "?"}"`}
                  {step.type === "update_field" && recordType
                    ? (() => {
                        const f = recordType.fields.find((x) => x.key === step.fieldKey);
                        const v = f?.options.find((o) => o.value === step.fieldValue)?.label ?? step.fieldValue ?? "";
                        return `: "${f?.label ?? step.fieldKey}" ← ${v}`;
                      })()
                    : stepSummary(step, channels, messageTemplates)}
                </span>
                <button onClick={() => removeAutomationStep(automation.id, step.id)} className="text-neutral-400 hover:text-red-500 text-xs shrink-0">
                  הסרה
                </button>
              </li>
            ))}
            {automation.steps.length === 0 && <p className="text-sm text-amber-600 dark:text-amber-400">עוד אין פעולות — בחרו למטה מה האוטומציה תעשה.</p>}
          </ol>

          <form onSubmit={handleAddStep} className="space-y-2">
            <div className="flex flex-wrap gap-2">
              <div className="w-full">
                <p className="text-xs text-neutral-500 mb-1.5">מה לעשות? בחרו פעולה:</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {(Object.keys(STEP_LABELS) as AutomationStepType[])
                    .filter((v) => v !== "update_field" || recordType)
                    .map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => (setStepType(v), setActionValue(""))}
                        className={`text-start text-xs px-2 py-2 rounded-md border ${stepType === v ? "border-neutral-900 dark:border-white bg-neutral-100 dark:bg-neutral-900 font-medium" : "border-neutral-200 dark:border-neutral-800"}`}
                      >
                        {STEP_ICONS[v]} {STEP_LABELS[v]}
                      </button>
                    ))}
                </div>
              </div>
              {stepType === "set_status" && (
                <select value={actionValue} onChange={(e) => setActionValue(e.target.value)} className={inputClass}>
                  <option value="">סטטוס…</option>
                  {leadStatuses.map((st) => (
                    <option key={st.id} value={st.name}>
                      {st.name}
                    </option>
                  ))}
                </select>
              )}
              {stepType === "move_stage" && (
                <select value={actionValue} onChange={(e) => setActionValue(e.target.value)} className={inputClass}>
                  <option value="">שלב…</option>
                  {pipelines.map((p) => (
                    <optgroup key={p.id} label={p.name}>
                      {p.stages.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              )}
              {stepType === "set_owner" && (
                <select value={actionValue} onChange={(e) => setActionValue(e.target.value)} className={inputClass}>
                  <option value="">ללא בעלים</option>
                  {members
                    .filter((m) => m.status === "active" || m.status === "invited")
                    .map((m) => (
                      <option key={m.id} value={m.email}>
                        {m.name}
                      </option>
                    ))}
                </select>
              )}
              {stepType === "wait" && (
                <input
                  value={waitMinutes}
                  onChange={(e) => setWaitMinutes(e.target.value)}
                  type="number"
                  min={0}
                  placeholder="דקות"
                  className={`w-28 ${inputClass}`}
                />
              )}
              {(stepType === "add_tag" || stepType === "notify") && (
                <input
                  value={stepValue}
                  onChange={(e) => setStepValue(e.target.value)}
                  placeholder={stepType === "add_tag" ? "שם התגית" : "טקסט ההתראה"}
                  className={`flex-1 min-w-[10rem] ${inputClass}`}
                />
              )}
              {stepType === "create_task" && (
                <>
                  <input value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="כותרת המשימה" className={`flex-1 min-w-[10rem] ${inputClass}`} />
                  <input
                    value={taskDays}
                    onChange={(e) => setTaskDays(e.target.value)}
                    type="number"
                    min={0}
                    title="תאריך יעד: בעוד כמה ימים (ריק = ללא)"
                    className={`w-20 ${inputClass}`}
                  />
                  <span className="text-xs text-neutral-400 self-center">ימים</span>
                </>
              )}
              {stepType === "update_field" && recordType && (
                <>
                  <select value={fieldKey} onChange={(e) => (setFieldKey(e.target.value), setFieldValue(""))} className={inputClass}>
                    <option value="">שדה…</option>
                    {recordType.fields.map((f) => (
                      <option key={f.id} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                  {updateTarget?.type === "select" ? (
                    <select value={fieldValue} onChange={(e) => setFieldValue(e.target.value)} className={inputClass}>
                      <option value="">ערך…</option>
                      {updateTarget.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input value={fieldValue} onChange={(e) => setFieldValue(e.target.value)} placeholder="ערך חדש" className={`flex-1 min-w-[8rem] ${inputClass}`} />
                  )}
                </>
              )}
              {stepType === "send_message" && (
                <>
                  <select value={channelId} onChange={(e) => setChannelId(e.target.value)} className={inputClass} title="מאיזה מספר ההודעה יוצאת">
                    <option value="">מספר ברירת המחדל</option>
                    <option value="__owner__">הוואטסאפ של בעל הליד</option>
                    {activeChannels.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.name}
                      </option>
                    ))}
                  </select>
                  <select value={messageMode} onChange={(e) => setMessageMode(e.target.value as "saved" | "template" | "text")} className={inputClass}>
                    <option value="saved">הודעה מוכנה</option>
                    <option value="template">תבנית מאושרת של מטא</option>
                    <option value="text">טקסט חופשי (רק בתוך 24 שעות)</option>
                  </select>
                  <select value={channelMode} onChange={(e) => setChannelMode(e.target.value as "" | "whatsapp" | "auto")} className={inputClass} title="מה קורה כשהוואטסאפ מנותק או לא מוגדר">
                    <option value="">ערוץ: ברירת מחדל של העסק</option>
                    <option value="whatsapp">וואטסאפ בלבד — ממתין לחיבור</option>
                    <option value="auto">אוטומטי — וואטסאפ, ואם לא מחובר: חלופה</option>
                  </select>
                  {channelMode === "auto" && (
                    <select value={fallback} onChange={(e) => setFallback(e.target.value as typeof fallback)} className={inputClass} title="החלופה כשהוואטסאפ לא מחובר">
                      <option value="">חלופה: ברירת המחדל של העסק</option>
                      {Object.entries(FALLBACK_LABELS).map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  )}
                </>
              )}
            </div>

            {stepType === "send_message" && messageMode === "saved" && (
              <select value={savedTemplateId} onChange={(e) => setSavedTemplateId(e.target.value)} className={`w-full ${inputClass}`}>
                <option value="">בחירת הודעה מוכנה…</option>
                {[...messageTemplates]
                  .sort((a, b) => a.position - b.position)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </select>
            )}
            {stepType === "send_message" && messageMode === "template" && (
              <div className="flex flex-wrap gap-2">
                <input
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  placeholder="שם התבנית"
                  dir="ltr"
                  className={`flex-1 min-w-[10rem] ${inputClass}`}
                />
                <input
                  value={templateLanguage}
                  onChange={(e) => setTemplateLanguage(e.target.value)}
                  dir="ltr"
                  title="קוד שפה"
                  className={`w-16 ${inputClass}`}
                />
                <input
                  value={templateParams}
                  onChange={(e) => setTemplateParams(e.target.value)}
                  placeholder="פרמטרים מופרדים ב-| (למשל {{first_name}} | חוליאן)"
                  className={`flex-[2] min-w-[14rem] ${inputClass}`}
                />
                <input
                  value={templateButtonParam}
                  onChange={(e) => setTemplateButtonParam(e.target.value)}
                  placeholder="סיומת לכפתור הקישור (למשל {{booking_token}})"
                  title="לתבנית עם כפתור קישור דינמי — הכפתור הזה חייב להיות הראשון בתבנית"
                  dir="ltr"
                  className={`w-full ${inputClass}`}
                />
              </div>
            )}
            {stepType === "send_message" && messageMode === "text" && (
              <textarea
                value={stepValue}
                onChange={(e) => setStepValue(e.target.value)}
                rows={3}
                placeholder="תוכן ההודעה — למשל: היי {{first_name}}, ניסיתי לחייג ולא היה מענה…"
                className={`w-full ${inputClass}`}
              />
            )}

            <button type="submit" className="px-3 py-1.5 text-sm rounded-md bg-tint text-white">
              + הוספת הפעולה
            </button>
          </form>
        </div>
      )}
    </li>
  );
}

const REMINDERS: { action: string; title: string; when: string }[] = [
  { action: "meeting_reminder_3d", title: "3 ימים לפני הפגישה", when: "באותה שעה של הפגישה" },
  { action: "meeting_reminder_1d", title: "יום לפני הפגישה", when: "באותה שעה של הפגישה" },
  { action: "meeting_reminder_day", title: "בבוקר הפגישה", when: "ב-9:00, או שעתיים לפני פגישה מוקדמת" },
];

// "Meeting set → reminders": the three reminders a lead gets after a meeting is booked, shown with the
// automations. They are scheduled when the meeting is booked (and move with it if its time changes).
function MeetingRemindersCard() {
  const { messageTemplates, updateMessageTemplate, meetingReminders, setMeetingReminders } = useStore();
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState("");
  const rows = REMINDERS.map((r) => ({ ...r, template: messageTemplates.find((t) => t.quickAction === r.action) }));

  return (
    <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 mb-2">
      <button onClick={() => setOpen(!open)} className="text-start w-full">
        <p className="font-medium text-sm">קבענו פגישה ← תזכורות ללקוח</p>
        <p className="text-xs text-neutral-500">
          כשקובעים פגישה בטופס קביעת הפגישה, הליד מקבל מהוואטסאפ של הנציג תזכורת 3 ימים לפני, יום לפני ובבוקר הפגישה. התזכורות זזות לבד אם הפגישה מוזזת.
        </p>
      </button>
      {open && (
        <div className="mt-3 space-y-4">
          {rows.map((r) => (
            <div key={r.action}>
              <p className="text-xs font-semibold text-neutral-500 mb-1">
                {r.title} <span className="font-normal text-neutral-400">· {r.when}</span>
              </p>
              {r.template ? (
                <>
                  <textarea
                    value={drafts[r.action] ?? r.template.body}
                    onChange={(e) => setDrafts((d) => ({ ...d, [r.action]: e.target.value }))}
                    rows={4}
                    dir="auto"
                    className="w-full px-2 py-1.5 text-sm rounded-lg border border-neutral-200 dark:border-neutral-800 bg-transparent"
                  />
                  <div className="flex items-center gap-3 text-xs mt-1">
                    {r.template.attachment && <span className="text-neutral-400">מצורף: {r.template.attachment.name ?? r.template.attachment.type}</span>}
                    <button
                      disabled={drafts[r.action] === undefined || drafts[r.action] === r.template.body}
                      onClick={async () => {
                        await updateMessageTemplate(r.template!.id, { body: drafts[r.action] });
                        setDrafts((d) => {
                          const n = { ...d };
                          delete n[r.action];
                          return n;
                        });
                        setSaved(r.action);
                      }}
                      className="px-2 py-1 rounded-md bg-tint text-white disabled:opacity-40"
                    >
                      שמירה
                    </button>
                    {saved === r.action && <span className="text-emerald-600">נשמר ✓</span>}
                  </div>
                </>
              ) : (
                <p className="text-xs text-amber-600">עדיין אין הודעה לתזכורת הזו. אפשר ליצור אותה ב: הגדרות ← הודעות מוכנות, ולשייך אותה לכפתור &quot;{r.title}&quot;.</p>
              )}
            </div>
          ))}
          <label className="flex items-start gap-2 text-sm pt-2 border-t border-neutral-200 dark:border-neutral-800">
            <Switch checked={meetingReminders} onChange={(v) => setMeetingReminders(v)} />
            <span>
              גם לפגישות שנקבעות מהיומן, מדף ההזמנה או מייבוא, וגם כשלנציג אין וואטסאפ מחובר (אז ממספר החברה)
              <span className="block text-xs text-neutral-500">כבוי: תזכורות רק לפגישות שנקבעות בטופס קביעת הפגישה, מנציג עם וואטסאפ מחובר.</span>
            </span>
          </label>
        </div>
      )}
    </div>
  );
}
