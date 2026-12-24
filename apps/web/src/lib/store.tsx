"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { supabase } from "./supabaseClient";
import { toLocalPhone } from "./phone";
import { apiPost } from "./api";
import { missingGates, openGateDialog, parseGateError, type MissingGate } from "./gates";
import { outcomePatch, stageOutcome } from "./stageOutcome";
import type {
  LeadStatus,
  ScheduledMessage,
  MessageTemplate,
  TemplateAttachment,
  DocumentTemplate,
  CrmDocument,
  DocSection,
  DocCover,
  DocumentView,
  CompanySignature,
  ObjectCategory,
  ObjectType,
  ObjectField,
  Role,
  Campaign,
  CampaignSpend,
  LeadSource,
  Channel,
  LeadAdPage,
  Contact,
  Pipeline,
  Stage,
  Opportunity,
  OpportunityStatus,
  Activity,
  Task,
  AppointmentType,
  Appointment,
  AvailabilityRule,
  LeadForm,
  FormField,
  Member,
  MemberRole,
  Automation,
  AutomationTriggerType,
  AutomationStep,
  AutomationRun,
  Notification,
} from "./types";

// Real Supabase-backed store. Every page reads/writes exclusively through
// useStore() — this is the module that used to be a localStorage mock; the
// shape of Store below is unchanged on purpose so pages didn't need to be
// rewritten, only the mutation methods became async (they now hit the DB).
//
// Pattern: fetch everything for the org once on mount into local state
// (a write-through cache), then every mutation does the Supabase write AND
// updates local state to match. This keeps reads (getContact,
// activitiesFor, etc.) synchronous for components while staying backed by
// a real, persisted, RLS-scoped database.

type State = {
  contacts: Contact[];
  pipelines: Pipeline[];
  opportunities: Opportunity[];
  activities: Activity[];
  tasks: Task[];
  fieldDefs: string[];
  // Typed lead fields (contact_field_defs) in the shape custom-object fields use.
  leadFields: ObjectField[];
  appointmentTypes: AppointmentType[];
  appointments: Appointment[];
  availability: AvailabilityRule[];
  forms: LeadForm[];
  members: Member[];
  currentMemberId: string;
  automations: Automation[];
  automationRuns: AutomationRun[];
  notifications: Notification[];
  channels: Channel[];
  leadAdPages: LeadAdPage[];
  campaigns: Campaign[];
  campaignSpend: CampaignSpend[];
  leadSources: LeadSource[];
  messageTemplates: MessageTemplate[];
  scheduledMessages: ScheduledMessage[];
  leadStatuses: LeadStatus[];
  documentTemplates: DocumentTemplate[];
  documents: CrmDocument[];
  objectTypes: ObjectType[];
  objectCategories: ObjectCategory[];
  roles: Role[];
  // Business settings (organizations row).
  pendingDrafts: { contactId: string; automationName: string; templateId?: string; text?: string }[]; // automation messages waiting for the agent to approve
  meetingReminders: boolean;
  afterMeetingChannelId?: string; // the number "after meeting" messages are always sent from
  mergeRepeatLeads: boolean;
  companySignature?: CompanySignature;
  lostReasons: string[]; // answers offered when a deal is not closed
};

const emptyState: State = {
  contacts: [],
  pipelines: [],
  opportunities: [],
  activities: [],
  tasks: [],
  fieldDefs: [],
  leadFields: [],
  appointmentTypes: [],
  appointments: [],
  availability: [],
  forms: [],
  members: [],
  currentMemberId: "",
  automations: [],
  automationRuns: [],
  notifications: [],
  channels: [],
  leadAdPages: [],
  campaigns: [],
  campaignSpend: [],
  leadSources: [],
  messageTemplates: [],
  scheduledMessages: [],
  leadStatuses: [],
  documentTemplates: [],
  documents: [],
  objectTypes: [],
  objectCategories: [],
  lostReasons: [],
  roles: [],
  meetingReminders: false,
  mergeRepeatLeads: true,
  pendingDrafts: [],
};

type ContactPatch = Partial<Pick<Contact, "name" | "phone" | "email" | "source" | "ownerEmail" | "campaignId" | "noAnswerCount">>;
type TemplatePatch = Partial<Pick<MessageTemplate, "name" | "body" | "quickAction" | "position">> & { attachment?: TemplateAttachment | null };
type CampaignPatch = Partial<Pick<Campaign, "name" | "platform" | "agency" | "archived">>;
type LeadSourcePatch = Partial<Pick<LeadSource, "name" | "defaultPlatform" | "defaultAgency" | "defaultCampaignId" | "active">>;
type OpportunityPatch = Partial<Pick<Opportunity, "title" | "value" | "lostReason">>;
type ImportRow = { name: string; phone?: string; email?: string; source?: string; fields?: Record<string, string> };

type Store = State & {
  loading: boolean;
  orgId: string;
  // runAutomations: true fires the "new lead" automations. Only for leads that come in (forms); a lead an agent adds by hand never does.
  addContact: (c: { name: string; phone?: string; email?: string; source?: string; runAutomations?: boolean }) => Promise<Contact>;
  getContact: (id: string) => Contact | undefined;
  updateContact: (contactId: string, patch: ContactPatch) => Promise<void>;
  deleteContact: (contactId: string) => Promise<void>;
  updateContactFields: (contactId: string, fields: Record<string, string>) => Promise<void>;
  addTag: (contactId: string, tag: string) => Promise<void>;
  removeTag: (contactId: string, tag: string) => Promise<void>;
  importContacts: (rows: ImportRow[]) => Promise<number>;

  addOpportunity: (o: { contactId: string; pipelineId: string; stageId: string; title: string; value: number }) => Promise<Opportunity>;
  updateOpportunity: (opportunityId: string, patch: OpportunityPatch) => Promise<void>;
  deleteOpportunity: (opportunityId: string) => Promise<void>;
  setOpportunityStatus: (opportunityId: string, status: OpportunityStatus, lostReason?: string) => Promise<void>;
  // Returns false when the move did not happen (e.g. a stage gate still has missing requirements).
  moveOpportunity: (opportunityId: string, stageId: string, opts?: { quiet?: boolean }) => Promise<boolean>;
  // Runs the automations of the stage the lead's open deal is in now (used once a meeting was saved after the move).
  runStageAutomations: (contactId: string) => Promise<void>;

  addNote: (contactId: string, text: string) => Promise<void>;
  updateNote: (activityId: string, text: string) => Promise<void>;
  deleteNote: (activityId: string) => Promise<void>;
  activitiesFor: (contactId: string) => Activity[];
  loadActivitiesFor: (contactId: string) => Promise<void>;

  addPipeline: (name: string) => Promise<Pipeline>;
  addStage: (pipelineId: string, name: string) => Promise<void>;
  renameStage: (pipelineId: string, stageId: string, name: string) => Promise<void>;
  deleteStage: (pipelineId: string, stageId: string) => Promise<{ ok: boolean; reason?: string }>;
  updateStage: (pipelineId: string, stageId: string, patch: { name?: string; color?: string; winProbability?: number; linkObjectTypeId?: string | null; asksLostReason?: boolean }) => Promise<void>;
  moveStage: (pipelineId: string, stageId: string, direction: -1 | 1) => Promise<void>;
  renamePipeline: (pipelineId: string, name: string) => Promise<void>;
  deletePipeline: (pipelineId: string) => Promise<{ ok: boolean; reason?: string }>;
  setStageColor: (pipelineId: string, stageId: string, color: string) => Promise<void>;

  addTask: (t: { title: string; contactId?: string; assignee?: string; dueDate?: string; dueTime?: string; templateId?: string; appointmentId?: string }) => Promise<Task>;
  toggleTask: (taskId: string) => Promise<void>;
  updateTask: (taskId: string, patch: { title?: string; assignee?: string | null; dueDate?: string | null; dueTime?: string | null; contactId?: string | null }) => Promise<void>;
  deleteTask: (taskId: string) => Promise<void>;

  addFieldDef: (name: string) => Promise<void>;
  removeFieldDef: (name: string) => Promise<void>;
  saveLeadField: (f: Omit<ObjectField, "id"> & { id?: string }) => Promise<ObjectField>;

  addAppointmentType: (name: string, durationMinutes: number) => Promise<void>;
  setAppointmentTypePublic: (id: string, publicBooking: boolean) => Promise<void>;
  setAppointmentTypeOwner: (id: string, email: string | null) => Promise<void>;
  addAppointment: (a: { contactId?: string; typeId: string; title: string; startAt: string; endAt: string; notes?: string }) => Promise<Appointment>;
  updateAppointment: (id: string, patch: Partial<Pick<Appointment, "title" | "startAt" | "endAt" | "notes">>) => Promise<void>;
  deleteAppointment: (id: string) => Promise<void>;
  setAvailability: (rules: AvailabilityRule[]) => Promise<void>;

  addForm: (name: string, fields: FormField[]) => Promise<LeadForm>;
  updateForm: (id: string, patch: Partial<Pick<LeadForm, "name" | "fields">>) => Promise<void>;
  deleteForm: (id: string) => Promise<void>;
  submitForm: (formId: string, values: Record<string, string>) => Promise<Contact | null>;

  addMember: (name: string, email: string, role: MemberRole) => Promise<void>;
  updateMemberRole: (id: string, role: MemberRole) => Promise<void>;
  setMemberCalendarColor: (id: string, color: number | null) => Promise<void>;
  saveRole: (r: Omit<Role, "id"> & { id?: string }) => Promise<Role>;
  deleteRole: (id: string) => Promise<void>;
  setMemberRoleId: (memberId: string, roleId: string | null) => Promise<void>;
  removeMember: (id: string) => Promise<void>;

  addAutomation: (a: { name: string; trigger: Automation["trigger"] }) => Promise<Automation>;
  updateAutomation: (id: string, patch: Partial<Pick<Automation, "name" | "trigger" | "active" | "stopOnReply" | "confirmBeforeSend">>) => Promise<void>;
  deleteAutomation: (id: string) => Promise<void>;
  addAutomationStep: (automationId: string, step: Omit<AutomationStep, "id">) => Promise<void>;
  removeAutomationStep: (automationId: string, stepId: string) => Promise<void>;

  markNotificationRead: (id: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;

  reloadIntegrations: () => Promise<void>;

  addCampaign: (c: { name: string; platform: string; agency?: string }) => Promise<Campaign>;
  updateCampaign: (id: string, patch: CampaignPatch) => Promise<void>;
  deleteCampaign: (id: string) => Promise<void>;
  mergeCampaigns: (sourceId: string, targetId: string) => Promise<void>;
  // amount null removes that entry.
  setSpend: (campaignId: string, day: string, amount: number | null, source?: string) => Promise<void>;
  importSpend: (rows: { campaignId: string; day: string; amount: number }[], source?: string) => Promise<number>;
  addLeadSource: (l: { name: string; defaultPlatform?: string; defaultAgency?: string; defaultCampaignId?: string }) => Promise<LeadSource>;
  updateLeadSource: (id: string, patch: LeadSourcePatch) => Promise<void>;
  deleteLeadSource: (id: string) => Promise<void>;

  addMessageTemplate: (t: { name: string; body: string; quickAction?: string }) => Promise<MessageTemplate>;
  updateMessageTemplate: (id: string, patch: TemplatePatch) => Promise<void>;
  uploadMedia: (file: File) => Promise<string>;
  addObjectType: (t: Omit<ObjectType, "id" | "position" | "fields"> & { fields: Omit<ObjectField, "id" | "objectTypeId" | "position">[] }) => Promise<ObjectType>;
  updateObjectType: (id: string, patch: Partial<Omit<ObjectType, "id" | "fields">>) => Promise<void>;
  deleteObjectType: (id: string) => Promise<void>;
  addObjectCategory: (name: string, icon?: string) => Promise<ObjectCategory>;
  updateObjectCategory: (id: string, patch: Partial<Omit<ObjectCategory, "id">>) => Promise<void>;
  deleteObjectCategory: (id: string) => Promise<void>;
  saveObjectField: (f: Omit<ObjectField, "id"> & { id?: string }) => Promise<ObjectField>;
  deleteObjectField: (f: ObjectField) => Promise<void>;
  addDocumentTemplate: (t: Omit<DocumentTemplate, "id" | "position">) => Promise<DocumentTemplate>;
  updateDocumentTemplate: (id: string, t: Omit<DocumentTemplate, "id" | "position">) => Promise<void>;
  deleteDocumentTemplate: (id: string) => Promise<void>;
  createDocument: (d: {
    templateId?: string;
    contactId: string;
    title: string;
    cover: DocCover;
    sections: DocSection[];
    signerFields: string[];
    value?: number;
    expiresAt?: string;
  }) => Promise<CrmDocument>;
  updateDocument: (
    id: string,
    patch: Partial<Pick<CrmDocument, "title" | "cover" | "sections" | "signerFields" | "value" | "expiresAt">> & { status?: "void" }
  ) => Promise<void>;
  loadDocumentViews: (documentId: string) => Promise<DocumentView[]>;
  setMeetingReminders: (on: boolean) => Promise<void>;
  setAfterMeetingChannel: (channelId: string | null) => Promise<void>;
  dismissDraft: () => void;
  setMergeRepeatLeads: (on: boolean) => Promise<void>;
  setCompanySignature: (sig: CompanySignature | null) => Promise<void>;
  setLostReasons: (reasons: string[]) => Promise<void>;
  deleteMessageTemplate: (id: string) => Promise<void>;

  addScheduledMessages: (rows: Row[]) => void;
  cancelScheduledMessage: (id: string) => Promise<void>;

  setHandlingStatus: (contactId: string, status: string | null) => Promise<void>;
  addLeadStatus: (name: string) => Promise<void>;
  renameLeadStatus: (id: string, name: string) => Promise<void>;
  deleteLeadStatus: (id: string) => Promise<void>;
  setLeadStatusColor: (id: string, color: string) => Promise<void>;
  moveLeadStatus: (id: string, direction: -1 | 1) => Promise<void>;
};

const StoreContext = createContext<Store | null>(null);

/* ============================= row <-> type mapping ============================= */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

function mapContact(r: Row): Contact {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone ?? undefined,
    email: r.email ?? undefined,
    source: r.source ?? undefined,
    tags: r.tags ?? [],
    fields: r.fields ?? {},
    ownerEmail: r.owner_email ?? undefined,
    campaignId: r.campaign_id ?? undefined,
    noAnswerCount: r.no_answer_count ?? 0,
    bookingToken: r.booking_token ?? undefined,
    lastActivityAt: r.last_activity_at ?? r.created_at,
    handlingStatus: r.handling_status ?? undefined,
    attribution: r.attribution ?? {},
    createdAt: r.created_at,
  };
}

function mapMessageTemplate(r: Row): MessageTemplate {
  return {
    id: r.id,
    name: r.name,
    body: r.body,
    quickAction: r.quick_action ?? undefined,
    position: r.position,
    attachment: r.attachment_url ? { url: r.attachment_url, type: r.attachment_type, name: r.attachment_name ?? undefined } : undefined,
  };
}

function mapDocumentTemplate(r: Row): DocumentTemplate {
  return {
    id: r.id,
    name: r.name,
    title: r.title ?? "",
    logoUrl: r.logo_url ?? undefined,
    coverImageUrl: r.cover_image_url ?? undefined,
    accentColor: r.accent_color ?? "#1e3a8a",
    sections: r.sections ?? [],
    signerFields: r.signer_fields ?? [],
    expiryDays: r.expiry_days ?? undefined,
    defaultValue: r.default_value != null ? Number(r.default_value) : undefined,
    position: r.position ?? 0,
  };
}

function mapDocument(r: Row): CrmDocument {
  const c = r.cover ?? {};
  const sig = r.signature;
  return {
    id: r.id,
    templateId: r.template_id ?? undefined,
    contactId: r.contact_id ?? undefined,
    token: r.token,
    title: r.title,
    cover: {
      title: c.title ?? r.title,
      preparedFor: c.prepared_for,
      date: c.date,
      logoUrl: c.logo_url,
      coverImageUrl: c.cover_image_url,
      accentColor: c.accent_color,
      senderName: c.sender_name,
      senderEmail: c.sender_email,
    },
    sections: r.sections ?? [],
    signerFields: r.signer_fields ?? [],
    value: r.value != null ? Number(r.value) : undefined,
    status: r.status,
    createdBy: r.created_by ?? undefined,
    sentAt: r.sent_at,
    expiresAt: r.expires_at ?? undefined,
    firstViewedAt: r.first_viewed_at ?? undefined,
    lastViewedAt: r.last_viewed_at ?? undefined,
    viewCount: r.view_count ?? 0,
    viewSeconds: r.view_seconds ?? 0,
    signedAt: r.signed_at ?? undefined,
    signature: sig ? { name: sig.name, image: sig.image, fields: sig.fields, ip: sig.ip, userAgent: sig.user_agent, contentHash: sig.content_hash } : undefined,
    declinedAt: r.declined_at ?? undefined,
    declineReason: r.decline_reason ?? undefined,
  };
}

const coverRow = (c: DocCover) => ({
  title: c.title,
  prepared_for: c.preparedFor,
  date: c.date,
  logo_url: c.logoUrl,
  cover_image_url: c.coverImageUrl,
  accent_color: c.accentColor,
  sender_name: c.senderName,
  sender_email: c.senderEmail,
});

function mapObjectField(r: Row): ObjectField {
  return {
    id: r.id,
    objectTypeId: r.object_type_id,
    key: r.key,
    label: r.label,
    type: r.type,
    options: r.options ?? [],
    relationTypeId: r.relation_type_id ?? undefined,
    section: r.section ?? undefined,
    required: r.required,
    showInList: r.show_in_list,
    position: r.position,
  };
}

// A lead field: key = label = the name stored in contacts.fields.
function mapLeadField(r: Row): ObjectField {
  return {
    id: r.id,
    objectTypeId: "contact",
    key: r.name,
    label: r.name,
    type: r.type ?? "text",
    options: r.options ?? [],
    section: r.section ?? undefined,
    required: false,
    showInList: r.show_in_list ?? false,
    position: r.position ?? 0,
  };
}

function mapRole(r: Row): Role {
  return {
    id: r.id,
    name: r.name,
    leadsScope: r.leads_scope,
    meetingsScope: r.meetings_scope ?? "all",
    tasksScope: r.tasks_scope ?? "all",
    objectAccess: r.object_access ?? {},
    canAssignLeads: r.can_assign_leads ?? true,
    canEditCampaign: r.can_edit_campaign ?? true,
    canDeleteLeads: r.can_delete_leads ?? false,
    features: r.features ?? undefined,
    position: r.position ?? 0,
  };
}

function mapObjectType(r: Row, fieldRows: Row[]): ObjectType {
  return {
    id: r.id,
    name: r.name,
    singular: r.singular,
    icon: r.icon ?? undefined,
    categoryId: r.category_id ?? undefined,
    position: r.position,
    titleField: r.title_field ?? undefined,
    stageField: r.stage_field ?? undefined,
    fields: fieldRows
      .filter((f) => f.object_type_id === r.id)
      .map(mapObjectField)
      .sort((a, b) => a.position - b.position),
  };
}

const fieldRow = (f: Omit<ObjectField, "id">) => ({
  object_type_id: f.objectTypeId,
  key: f.key,
  label: f.label,
  type: f.type,
  options: f.options,
  relation_type_id: f.relationTypeId ?? null,
  section: f.section ?? null,
  required: f.required,
  show_in_list: f.showInList,
  position: f.position,
});

function mapCampaign(r: Row): Campaign {
  return {
    id: r.id,
    name: r.name,
    platform: r.platform,
    agency: r.agency ?? undefined,
    externalId: r.external_id ?? undefined,
    archived: r.archived,
    createdAt: r.created_at,
  };
}

function mapCampaignSpend(r: Row): CampaignSpend {
  return { id: r.id, campaignId: r.campaign_id, day: r.day, amount: Number(r.amount), currency: r.currency, source: r.source };
}

function mapLeadSource(r: Row): LeadSource {
  return {
    id: r.id,
    name: r.name,
    token: r.token,
    defaultPlatform: r.default_platform ?? undefined,
    defaultAgency: r.default_agency ?? undefined,
    defaultCampaignId: r.default_campaign_id ?? undefined,
    active: r.active,
    lastReceivedAt: r.last_received_at ?? undefined,
    receivedCount: r.received_count ?? 0,
    fieldMap: r.field_map ?? {},
    lastPayload: r.last_payload ?? undefined,
    lastError: r.last_error ?? undefined,
    createdAt: r.created_at,
  };
}

function mapStage(r: Row): Stage {
  return { id: r.id, name: r.name, winProbability: r.win_probability, color: r.color ?? undefined, linkObjectTypeId: r.link_object_type_id ?? undefined, asksLostReason: Boolean(r.asks_lost_reason) };
}

function mapPipeline(r: Row, stageRows: Row[]): Pipeline {
  return {
    id: r.id,
    name: r.name,
    stages: stageRows
      .filter((s) => s.pipeline_id === r.id)
      .sort((a, b) => a.position - b.position)
      .map(mapStage),
  };
}

function mapOpportunity(r: Row): Opportunity {
  return {
    id: r.id,
    contactId: r.contact_id,
    pipelineId: r.pipeline_id,
    stageId: r.stage_id,
    title: r.title,
    value: Number(r.value),
    status: r.status ?? "open",
    lostReason: r.lost_reason ?? undefined,
    closedAt: r.closed_at ?? undefined,
    createdAt: r.created_at,
    stageChangedAt: r.stage_changed_at ?? r.created_at,
  };
}

function mapActivity(r: Row): Activity {
  return { id: r.id, contactId: r.contact_id, type: r.type, text: r.text, createdAt: r.created_at };
}

function mapTask(r: Row): Task {
  return {
    id: r.id,
    title: r.title,
    contactId: r.contact_id ?? undefined,
    recordId: r.record_id ?? undefined,
    assignee: r.assignee ?? undefined,
    createdBy: r.created_by ?? undefined,
    dueDate: r.due_date ?? undefined,
    dueTime: r.due_time ?? undefined,
    done: r.done,
    templateId: r.template_id ?? undefined,
    appointmentId: r.appointment_id ?? undefined,
    createdAt: r.created_at,
  };
}

function mapAppointmentType(r: Row): AppointmentType {
  return {
    id: r.id,
    name: r.name,
    durationMinutes: r.duration_minutes,
    publicBooking: r.public_booking ?? false,
    defaultOwnerEmail: r.default_owner_email ?? undefined,
  };
}

function mapAppointment(r: Row): Appointment {
  return {
    id: r.id,
    contactId: r.contact_id ?? undefined,
    typeId: r.type_id,
    title: r.title,
    startAt: r.start_at,
    endAt: r.end_at,
    notes: r.notes ?? undefined,
    ownerUserId: r.owner_user_id ?? undefined,
    createdAt: r.created_at,
  };
}

function mapAvailability(r: Row): AvailabilityRule {
  return { day: r.day, startTime: r.start_time.slice(0, 5), endTime: r.end_time.slice(0, 5) };
}

function mapFormField(r: Row): FormField {
  return { key: r.key, label: r.label, type: r.type, required: r.required };
}

function mapForm(r: Row, fieldRows: Row[]): LeadForm {
  return {
    id: r.id,
    name: r.name,
    createdAt: r.created_at,
    fields: fieldRows
      .filter((f) => f.form_id === r.id)
      .sort((a, b) => a.position - b.position)
      .map(mapFormField),
  };
}

function mapAutomationStep(r: Row): AutomationStep {
  return {
    id: r.id,
    type: r.type,
    message: r.message ?? undefined,
    channelId: r.channel_id ?? undefined,
    sender: r.sender ?? "channel",
    channelMode: r.channel_mode ?? undefined,
    fallback: r.fallback ?? undefined,
    messageTemplateId: r.message_template_id ?? undefined,
    templateName: r.template_name ?? undefined,
    templateLanguage: r.template_language ?? undefined,
    templateParams: r.template_params ?? [],
    templateButtonParam: r.template_button_param ?? undefined,
    waitMinutes: r.wait_minutes ?? undefined,
    tag: r.tag ?? undefined,
    notifyText: r.notify_text ?? undefined,
    fieldKey: r.field_key ?? undefined,
    fieldValue: r.field_value ?? undefined,
    taskTitle: r.task_title ?? undefined,
    taskDueDays: r.task_due_days ?? undefined,
  };
}

function mapAutomation(r: Row, stepRows: Row[]): Automation {
  return {
    id: r.id,
    name: r.name,
    active: r.active,
    stopOnReply: r.stop_on_reply ?? true,
    confirmBeforeSend: r.confirm_before_send ?? false,
    trigger: {
      type: r.trigger_type,
      pipelineId: r.trigger_pipeline_id ?? undefined,
      stageId: r.trigger_stage_id ?? undefined,
      tag: r.trigger_tag ?? undefined,
      source: r.trigger_source ?? undefined,
      status: r.trigger_status ?? undefined,
      objectTypeId: r.trigger_object_type_id ?? undefined,
      field: r.trigger_field ?? undefined,
      value: r.trigger_value ?? undefined,
    },
    steps: stepRows
      .filter((s) => s.automation_id === r.id)
      .sort((a, b) => a.position - b.position)
      .map(mapAutomationStep),
    createdAt: r.created_at,
  };
}

function mapAutomationRun(r: Row): AutomationRun {
  return {
    id: r.id,
    automationId: r.automation_id,
    contactId: r.contact_id ?? undefined,
    recordId: r.record_id ?? undefined,
    ranAt: r.ran_at,
    status: r.status ?? "completed",
    resumeAt: r.resume_at ?? undefined,
    stepsLog: r.steps_log ?? [],
  };
}

// A notification aimed at one person (target_email) is only for them.
function isForMe(r: Row, myEmail?: string | null): boolean {
  return !r.target_email || r.target_email.toLowerCase() === (myEmail ?? "").toLowerCase();
}

function mapNotification(r: Row): Notification {
  return { id: r.id, text: r.text, contactId: r.contact_id ?? undefined, url: r.url ?? undefined, createdAt: r.created_at, read: r.read };
}

function mapChannel(r: Row): Channel {
  return {
    id: r.id,
    name: r.name,
    provider: r.provider,
    externalId: r.external_id,
    wabaId: r.waba_id ?? undefined,
    displayPhone: r.display_phone ?? undefined,
    ownerMembershipId: r.owner_membership_id ?? undefined,
    isDefault: r.is_default,
    active: r.active,
    onboarding: r.onboarding ?? "manual",
    onboardedAt: r.onboarded_at ?? undefined,
    historySyncRequestedAt: r.history_sync_requested_at ?? undefined,
    status: r.status ?? undefined,
    unhealthySince: r.unhealthy_since ?? undefined,
    createdAt: r.created_at,
  };
}

function mapScheduledMessage(r: Row): ScheduledMessage {
  return {
    id: r.id,
    contactId: r.contact_id,
    appointmentId: r.appointment_id ?? undefined,
    label: r.label,
    sendAt: r.send_at,
    status: r.status,
    error: r.error ?? undefined,
  };
}

function mapLeadAdPage(r: Row): LeadAdPage {
  return { id: r.id, pageId: r.page_id, pageName: r.page_name ?? undefined, createdAt: r.created_at };
}

function upsertById<T extends { id: string }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i === -1) return [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
}

function mergeById<T extends { id: string }>(list: T[], items: T[]): T[] {
  return items.reduce(upsertById, list);
}

type TriggerResult = { contact: Row | null; activities: Row[]; notifications: Row[]; runs: Row[]; drafts?: { contactId: string; automationName: string; templateId?: string; text?: string }[] };

// Supabase caps a single select at 1000 rows; an org with thousands of leads
// would be silently truncated without paging.
const PAGE = 1000;
async function fetchAll(table: string, order = "created_at"): Promise<{ data: Row[] }> {
  const page = (from: number) =>
    supabase.from(table).select("*", from === 0 ? { count: "exact" } : undefined).order(order).order("id").range(from, from + PAGE - 1);
  // First page also returns the total, so the remaining pages can be fetched
  // in parallel instead of one round trip after another.
  const first = await page(0);
  if (first.error) throw first.error;
  const rows: Row[] = [...(first.data ?? [])];
  const total = first.count ?? rows.length;
  if (rows.length < PAGE || total <= PAGE) return { data: rows };
  const rest = await Promise.all(
    Array.from({ length: Math.ceil((total - PAGE) / PAGE) }, (_, i) => page((i + 1) * PAGE))
  );
  for (const r of rest) {
    if (r.error) throw r.error;
    rows.push(...(r.data ?? []));
  }
  return { data: rows };
}

export function StoreProvider({
  orgId,
  userId,
  children,
}: {
  orgId: string;
  userId: string;
  children: ReactNode;
}) {
  const [state, setState] = useState<State>(emptyState);
  const [loading, setLoading] = useState(true);
  const myEmailRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;

    async function loadAll() {
      setLoading(true);
      const [
        contactsRes,
        pipelinesRes,
        stagesRes,
        opportunitiesRes,
        activitiesRes,
        tasksRes,
        fieldDefsRes,
        appointmentTypesRes,
        appointmentsRes,
        availabilityRes,
        formsRes,
        formFieldsRes,
        membershipsRes,
        invitationsRes,
        automationsRes,
        automationStepsRes,
        notificationsRes,
        channelsRes,
        leadAdPagesRes,
        campaignsRes,
        leadSourcesRes,
        templatesRes,
        scheduledRes,
        leadStatusesRes,
        orgRes,
        documentTemplatesRes,
        objectTypesRes,
        objectCategoriesRes,
        objectFieldsRes,
        rolesRes,
      ] = await Promise.all([
        fetchAll("contacts"),
        supabase.from("pipelines").select("*").order("created_at"),
        supabase.from("stages").select("*"),
        fetchAll("opportunities"),
        // Timelines load per lead (loadActivitiesFor) — an org's full
        // history is tens of thousands of rows.
        Promise.resolve({ data: [] as Row[] }),
        fetchAll("tasks"),
        supabase.from("contact_field_defs").select("*").order("position"),
        supabase.from("appointment_types").select("*"),
        fetchAll("appointments", "start_at"),
        supabase.from("availability_rules").select("*"),
        supabase.from("forms").select("*").order("created_at"),
        supabase.from("form_fields").select("*"),
        supabase.from("memberships").select("id, user_id, role, role_id, calendar_color, created_at, users(email, full_name)"),
        supabase.from("invitations").select("*"),
        supabase.from("automations").select("*").order("created_at"),
        supabase.from("automation_steps").select("*"),
        supabase.from("notifications").select("*").order("created_at", { ascending: false }).limit(200),
        supabase.from("channels").select("*").order("created_at"),
        supabase.from("lead_ad_pages").select("*").order("created_at"),
        supabase.from("campaigns").select("*").order("created_at"),
        supabase.from("lead_sources").select("*").order("created_at"),
        supabase.from("message_templates").select("*").order("position"),
        // Upcoming and recently failed reminders; sent ones live in the timeline.
        supabase.from("scheduled_messages").select("*").in("status", ["pending", "sending", "failed"]).order("send_at").limit(1000),
        supabase.from("lead_statuses").select("*").order("position"),
        supabase.from("organizations").select("meeting_reminders, merge_repeat_leads, company_signature, lost_reasons, automation_defaults").eq("id", orgId).maybeSingle(),
        supabase.from("document_templates").select("*").order("position"),
        supabase.from("object_types").select("*").order("position"),
        supabase.from("object_categories").select("*").order("position"),
        supabase.from("object_fields").select("*").order("position"),
        supabase.from("roles").select("*").order("position"),
      ]);

      if (cancelled) return;

      const stageRows = stagesRes.data ?? [];
      const formFieldRows = formFieldsRes.data ?? [];
      const automationStepRows = automationStepsRes.data ?? [];

      const members: Member[] = [
        ...(membershipsRes.data ?? []).map(
          (m: Row): Member => ({
            id: `mem:${m.id}`,
            name: m.users?.full_name || m.users?.email || "—",
            email: m.users?.email ?? "",
            role: m.role as MemberRole,
            roleId: m.role_id ?? undefined,
            userId: m.user_id ?? undefined,
            calendarColor: m.calendar_color ?? undefined,
            status: "active",
            createdAt: m.created_at,
          })
        ),
        ...(invitationsRes.data ?? []).map(
          (inv: Row): Member => ({
            id: `inv:${inv.id}`,
            name: inv.name || inv.email,
            email: inv.email,
            role: inv.role as MemberRole,
            roleId: inv.role_id ?? undefined,
            status: "invited",
            createdAt: inv.created_at,
          })
        ),
      ];
      const myMembership = (membershipsRes.data ?? []).find((m: Row) => m.user_id === userId);
      myEmailRef.current = (myMembership?.users as { email?: string } | undefined)?.email;

      setState((prev) => ({
        ...prev,
        contacts: (contactsRes.data ?? []).map(mapContact),
        pipelines: (pipelinesRes.data ?? []).map((p: Row) => mapPipeline(p, stageRows)),
        opportunities: (opportunitiesRes.data ?? []).map(mapOpportunity),
        activities: (activitiesRes.data ?? []).map(mapActivity),
        tasks: (tasksRes.data ?? []).map(mapTask),
        fieldDefs: (fieldDefsRes.data ?? []).map((r: Row) => r.name),
        leadFields: (fieldDefsRes.data ?? []).map(mapLeadField),
        appointmentTypes: (appointmentTypesRes.data ?? []).map(mapAppointmentType),
        appointments: (appointmentsRes.data ?? []).map(mapAppointment),
        availability: (availabilityRes.data ?? []).map(mapAvailability),
        forms: (formsRes.data ?? []).map((f: Row) => mapForm(f, formFieldRows)),
        members,
        currentMemberId: myMembership ? `mem:${myMembership.id}` : "",
        automations: (automationsRes.data ?? []).map((a: Row) => mapAutomation(a, automationStepRows)),
        notifications: (notificationsRes.data ?? []).filter((n: Row) => isForMe(n, (myMembership?.users as { email?: string } | undefined)?.email)).map(mapNotification),
        channels: (channelsRes.data ?? []).map(mapChannel),
        leadAdPages: (leadAdPagesRes.data ?? []).map(mapLeadAdPage),
        campaigns: (campaignsRes.data ?? []).map(mapCampaign),
        leadSources: (leadSourcesRes.data ?? []).map(mapLeadSource),
        messageTemplates: (templatesRes.data ?? []).map(mapMessageTemplate),
        scheduledMessages: (scheduledRes.data ?? []).map(mapScheduledMessage),
        leadStatuses: (leadStatusesRes.data ?? []).map((r: Row) => ({ id: r.id, name: r.name, position: r.position, color: r.color ?? undefined })),
        meetingReminders: Boolean(orgRes.data?.meeting_reminders),
        afterMeetingChannelId: (orgRes.data?.automation_defaults as { after_meeting_channel_id?: string } | null)?.after_meeting_channel_id || undefined,
        mergeRepeatLeads: orgRes.data?.merge_repeat_leads !== false,
        companySignature: orgRes.data?.company_signature ?? undefined,
        lostReasons: Array.isArray(orgRes.data?.lost_reasons) ? (orgRes.data.lost_reasons as string[]) : [],
        documentTemplates: (documentTemplatesRes.data ?? []).map(mapDocumentTemplate),
        objectTypes: (objectTypesRes.data ?? []).map((t: Row) => mapObjectType(t, objectFieldsRes.data ?? [])),
        objectCategories: (objectCategoriesRes.data ?? []).map((c: Row) => ({ id: c.id, name: c.name, icon: c.icon ?? undefined, position: c.position })),
        roles: (rolesRes.data ?? []).map(mapRole),
      }));
      setLoading(false);

      // Heavy, rarely-needed history loads after the app is already usable
      // (automation run log, ad spend, documents). Merged by id so rows that
      // realtime or an action added meanwhile are kept.
      const [runsRes, spendRes, docsRes] = await Promise.all([
        fetchAll("automation_runs", "ran_at").catch(() => ({ data: [] as Row[] })),
        fetchAll("campaign_spend").catch(() => ({ data: [] as Row[] })),
        fetchAll("documents", "sent_at").catch(() => ({ data: [] as Row[] })),
      ]);
      if (cancelled) return;
      setState((st) => ({
        ...st,
        automationRuns: mergeById(runsRes.data.map(mapAutomationRun), st.automationRuns),
        campaignSpend: mergeById(spendRes.data.map(mapCampaignSpend), st.campaignSpend),
        documents: mergeById(docsRes.data.map(mapDocument), st.documents),
      }));
    }

    loadAll();
    return () => {
      cancelled = true;
    };
  }, [orgId, userId]);

  // Leads arriving from webhooks (Lead Ads, WhatsApp) and effects of
  // automations resumed by the cron job happen outside this tab — stream
  // them in so nobody has to refresh to see a new lead.
  useEffect(() => {
    const filter = `org_id=eq.${orgId}`;
    const channel = supabase
      .channel(`org-${orgId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "contacts", filter }, (payload) => {
        if (payload.eventType === "DELETE") {
          const id = (payload.old as Row).id;
          setState((s) => ({ ...s, contacts: s.contacts.filter((c) => c.id !== id) }));
        } else {
          const contact = mapContact(payload.new as Row);
          setState((s) => ({ ...s, contacts: upsertById(s.contacts, contact) }));
        }
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "opportunities", filter }, (payload) => {
        if (payload.eventType === "DELETE") {
          const id = (payload.old as Row).id;
          setState((s) => ({ ...s, opportunities: s.opportunities.filter((o) => o.id !== id) }));
        } else {
          const opp = mapOpportunity(payload.new as Row);
          setState((s) => ({ ...s, opportunities: upsertById(s.opportunities, opp) }));
        }
      })
      // Tasks handed over by a colleague (or changed by one) show up without a refresh.
      .on("postgres_changes", { event: "*", schema: "public", table: "tasks", filter }, (payload) => {
        if (payload.eventType === "DELETE") {
          const id = (payload.old as Row).id;
          setState((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id) }));
        } else {
          const task = mapTask(payload.new as Row);
          setState((s) => ({ ...s, tasks: upsertById(s.tasks, task) }));
        }
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "campaigns", filter }, (payload) => {
        if (payload.eventType === "DELETE") return;
        const campaign = mapCampaign(payload.new as Row);
        setState((s) => ({ ...s, campaigns: upsertById(s.campaigns, campaign) }));
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "scheduled_messages", filter }, (payload) => {
        if (payload.eventType === "DELETE") {
          const id = (payload.old as Row).id;
          setState((s) => ({ ...s, scheduledMessages: s.scheduledMessages.filter((m) => m.id !== id) }));
          return;
        }
        const m = mapScheduledMessage(payload.new as Row);
        setState((s) => ({ ...s, scheduledMessages: upsertById(s.scheduledMessages, m) }));
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "activities", filter }, (payload) => {
        const activity = mapActivity(payload.new as Row);
        setState((s) => ({ ...s, activities: upsertById(s.activities, activity) }));
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "appointments", filter }, (payload) => {
        if (payload.eventType === "DELETE") {
          const id = (payload.old as Row).id;
          setState((s) => ({ ...s, appointments: s.appointments.filter((a) => a.id !== id) }));
        } else {
          const appointment = mapAppointment(payload.new as Row);
          setState((s) => ({ ...s, appointments: upsertById(s.appointments, appointment) }));
        }
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "documents", filter }, (payload) => {
        if (payload.eventType === "DELETE") {
          const id = (payload.old as Row).id;
          setState((s) => ({ ...s, documents: s.documents.filter((d) => d.id !== id) }));
          return;
        }
        const d = mapDocument(payload.new as Row);
        setState((s) => ({ ...s, documents: upsertById(s.documents, d) }));
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter }, (payload) => {
        if (payload.eventType === "DELETE") return;
        if (!isForMe(payload.new as Row, myEmailRef.current)) return;
        const notification = mapNotification(payload.new as Row);
        setState((s) => ({ ...s, notifications: upsertById(s.notifications, notification) }));
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [orgId]);

  // Safety net for the stream above: a sleeping laptop, a background tab or a
  // dropped connection loses events without any error. So new leads (and their
  // deals) are also fetched when the tab comes back, the network returns, and
  // every 20 seconds while it's open.
  const contactsRef = useRef(state.contacts);
  useEffect(() => {
    contactsRef.current = state.contacts;
  });
  useEffect(() => {
    if (!orgId || !userId) return;
    let busy = false;
    async function catchUp() {
      if (busy || document.visibilityState === "hidden") return;
      busy = true;
      try {
        const since = contactsRef.current.reduce((m, c) => (c.createdAt > m ? c.createdAt : m), "");
        let q = supabase.from("contacts").select("*").eq("org_id", orgId).order("created_at", { ascending: false }).limit(100);
        if (since) q = q.gt("created_at", since);
        const { data: fresh } = await q;
        if (!fresh?.length) return;
        const { data: deals } = await supabase.from("opportunities").select("*").in("contact_id", fresh.map((c: Row) => c.id));
        setState((st) => ({
          ...st,
          contacts: mergeById(st.contacts, fresh.map(mapContact)),
          opportunities: mergeById(st.opportunities, (deals ?? []).map(mapOpportunity)),
        }));
      } finally {
        busy = false;
      }
    }
    const timer = setInterval(catchUp, 20000);
    document.addEventListener("visibilitychange", catchUp);
    window.addEventListener("focus", catchUp);
    window.addEventListener("online", catchUp);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", catchUp);
      window.removeEventListener("focus", catchUp);
      window.removeEventListener("online", catchUp);
    };
  }, [orgId, userId]);

  const reloadIntegrations = useCallback(async () => {
    const [channelsRes, pagesRes] = await Promise.all([
      supabase.from("channels").select("*").order("created_at"),
      supabase.from("lead_ad_pages").select("*").order("created_at"),
    ]);
    setState((s) => ({
      ...s,
      channels: (channelsRes.data ?? []).map(mapChannel),
      leadAdPages: (pagesRes.data ?? []).map(mapLeadAdPage),
    }));
  }, []);

  // Automations execute on the server (real WhatsApp sends, durable waits).
  // The response carries whatever the immediate steps changed so the UI
  // updates without waiting for realtime; merges are by id, so realtime
  // delivering the same rows again is harmless.
  async function runAutomations(
    type: AutomationTriggerType,
    contactId: string,
    ctx: { pipelineId?: string; stageId?: string; tag?: string; status?: string } = {}
  ): Promise<void> {
    const hasCandidate = state.automations.some((a) => a.active && a.trigger.type === type);
    if (!hasCandidate) return;
    try {
      const result = await apiPost<TriggerResult>("/api/automations/trigger", { type, contactId, ctx });
      setState((s) => ({
        ...s,
        contacts: result.contact ? upsertById(s.contacts, mapContact(result.contact)) : s.contacts,
        activities: mergeById(s.activities, result.activities.map(mapActivity)),
        notifications: mergeById(s.notifications, result.notifications.map(mapNotification)),
        automationRuns: mergeById(s.automationRuns, result.runs.map(mapAutomationRun)),
        pendingDrafts: [...s.pendingDrafts, ...(result.drafts ?? [])],
      }));
    } catch (err) {
      // The lead/tag/stage change itself already succeeded — don't fail it
      // because an automation couldn't run.
      console.error("automation trigger failed", err);
    }
  }

  const getContact: Store["getContact"] = (id) => state.contacts.find((c) => c.id === id);

  const loadActivitiesFor: Store["loadActivitiesFor"] = useCallback(async (contactId: string) => {
    const { data } = await supabase
      .from("activities")
      .select("*")
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(500);
    if (data) setState((s) => ({ ...s, activities: mergeById(s.activities, data.map(mapActivity)) }));
  }, []);

  const activitiesFor: Store["activitiesFor"] = (contactId) =>
    state.activities.filter((a) => a.contactId === contactId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const addContact: Store["addContact"] = async (c) => {
    const { data, error } = await supabase
      .from("contacts")
      .insert({ org_id: orgId, name: c.name, phone: toLocalPhone(c.phone) ?? undefined, email: c.email, source: c.source })
      .select()
      .single();
    if (error || !data) throw error;
    const contact = mapContact(data);
    setState((s) => ({ ...s, contacts: upsertById(s.contacts, contact) }));
    if (c.runAutomations === true) await runAutomations("new_contact", contact.id);
    return contact;
  };

  const updateContact: Store["updateContact"] = async (contactId, patch) => {
    const payload: Row = {};
    if (patch.name !== undefined) payload.name = patch.name;
    if (patch.phone !== undefined) payload.phone = patch.phone ?? null;
    if (patch.email !== undefined) payload.email = patch.email ?? null;
    if (patch.source !== undefined) payload.source = patch.source ?? null;
    if ("ownerEmail" in patch) payload.owner_email = patch.ownerEmail || null;
    if ("campaignId" in patch) payload.campaign_id = patch.campaignId || null;
    if (patch.noAnswerCount !== undefined) payload.no_answer_count = patch.noAnswerCount;
    const { data } = await supabase.from("contacts").update(payload).eq("id", contactId).select().single();
    if (!data) return;
    const updated = mapContact(data);
    setState((s) => ({ ...s, contacts: s.contacts.map((c) => (c.id === contactId ? updated : c)) }));
  };

  const deleteContact: Store["deleteContact"] = async (contactId) => {
    await supabase.from("contacts").delete().eq("id", contactId);
    setState((s) => ({
      ...s,
      contacts: s.contacts.filter((c) => c.id !== contactId),
      opportunities: s.opportunities.filter((o) => o.contactId !== contactId),
      activities: s.activities.filter((a) => a.contactId !== contactId),
      tasks: s.tasks.map((t) => (t.contactId === contactId ? { ...t, contactId: undefined } : t)),
    }));
    // opportunities/activities cascade via ON DELETE CASCADE; tasks unlink via ON DELETE SET NULL
  };

  const updateContactFields: Store["updateContactFields"] = async (contactId, fields) => {
    const contact = state.contacts.find((c) => c.id === contactId);
    if (!contact) return;
    const mergedFields = { ...contact.fields, ...fields };
    const { data } = await supabase.from("contacts").update({ fields: mergedFields }).eq("id", contactId).select().single();
    const newDefNames = Object.keys(fields).filter((k) => !state.fieldDefs.includes(k));
    if (newDefNames.length) {
      await supabase.from("contact_field_defs").upsert(
        newDefNames.map((name) => ({ org_id: orgId, name })),
        { onConflict: "org_id,name", ignoreDuplicates: true }
      );
    }
    setState((s) => ({
      ...s,
      contacts: data ? s.contacts.map((c) => (c.id === contactId ? mapContact(data) : c)) : s.contacts,
      fieldDefs: Array.from(new Set([...s.fieldDefs, ...newDefNames])),
    }));
  };

  const addTag: Store["addTag"] = async (contactId, tag) => {
    const contact = state.contacts.find((c) => c.id === contactId);
    if (!contact || contact.tags.includes(tag)) return;

    const { data } = await supabase
      .from("contacts")
      .update({ tags: [...contact.tags, tag] })
      .eq("id", contactId)
      .select()
      .single();
    if (data) setState((s) => ({ ...s, contacts: upsertById(s.contacts, mapContact(data)) }));
    await runAutomations("tag_added", contactId, { tag });
  };

  const removeTag: Store["removeTag"] = async (contactId, tag) => {
    const contact = state.contacts.find((c) => c.id === contactId);
    if (!contact) return;
    const newTags = contact.tags.filter((t) => t !== tag);
    const { data } = await supabase.from("contacts").update({ tags: newTags }).eq("id", contactId).select().single();
    if (data) setState((s) => ({ ...s, contacts: s.contacts.map((c) => (c.id === contactId ? mapContact(data) : c)) }));
  };

  const importContacts: Store["importContacts"] = async (rows) => {
    const validRows = rows.filter((r) => r.name?.trim());
    if (validRows.length === 0) return 0;
    const { data, error } = await supabase
      .from("contacts")
      .insert(
        validRows.map((r) => ({
          org_id: orgId,
          name: r.name,
          phone: r.phone,
          email: r.email,
          source: r.source ?? "ייבוא CSV",
          fields: r.fields ?? {},
        }))
      )
      .select();
    if (error || !data) throw error;
    const newContacts = data.map(mapContact);
    const newFieldNames = newContacts.flatMap((c) => Object.keys(c.fields)).filter((k) => !state.fieldDefs.includes(k));
    if (newFieldNames.length) {
      await supabase.from("contact_field_defs").upsert(
        Array.from(new Set(newFieldNames)).map((name) => ({ org_id: orgId, name })),
        { onConflict: "org_id,name", ignoreDuplicates: true }
      );
    }
    setState((s) => ({
      ...s,
      contacts: [...s.contacts, ...newContacts],
      fieldDefs: Array.from(new Set([...s.fieldDefs, ...newFieldNames])),
    }));
    return newContacts.length;
  };

  const addOpportunity: Store["addOpportunity"] = async (o) => {
    // A lead keeps one open deal per pipeline: if it has one, move that deal instead of opening a second.
    const existing = state.opportunities.find((x) => x.contactId === o.contactId && x.pipelineId === o.pipelineId && x.status === "open");
    if (existing) {
      if (existing.stageId !== o.stageId) await moveOpportunity(existing.id, o.stageId, { quiet: true });
      return existing;
    }
    const entered = state.pipelines.find((p) => p.id === o.pipelineId)?.stages.find((st) => st.id === o.stageId);
    const { data, error } = await supabase
      .from("opportunities")
      .insert({ org_id: orgId, contact_id: o.contactId, pipeline_id: o.pipelineId, stage_id: o.stageId, title: o.title, value: o.value, ...outcomePatch(stageOutcome(entered), "open") })
      .select()
      .single();
    if (error?.code === "23505") {
      // The database already has an open deal for this lead (our state was behind): use it.
      const { data: found } = await supabase.from("opportunities").select("*").eq("contact_id", o.contactId).eq("pipeline_id", o.pipelineId).eq("status", "open").maybeSingle();
      if (found) {
        const opp = mapOpportunity(found);
        setState((s) => ({ ...s, opportunities: upsertById(s.opportunities, opp) }));
        if (opp.stageId !== o.stageId) await moveOpportunity(opp.id, o.stageId, { quiet: true });
        return opp;
      }
    }
    if (error || !data) throw error;
    const opp = mapOpportunity(data);
    setState((s) => ({ ...s, opportunities: upsertById(s.opportunities, opp) }));
    // A deal entering a stage is a stage change too (same as moving into it).
    if (!(await waitsForMeeting(o.contactId, entered?.name ?? ""))) await runAutomations("stage_change", o.contactId, { pipelineId: o.pipelineId, stageId: o.stageId });
    return opp;
  };

  const updateOpportunity: Store["updateOpportunity"] = async (opportunityId, patch) => {
    const { lostReason, ...rest } = patch;
    const payload: Row = { ...rest };
    if ("lostReason" in patch) payload.lost_reason = lostReason?.trim() || null;
    const { data } = await supabase.from("opportunities").update(payload).eq("id", opportunityId).select().single();
    if (data) setState((s) => ({ ...s, opportunities: s.opportunities.map((o) => (o.id === opportunityId ? mapOpportunity(data) : o)) }));
  };

  const setOpportunityStatus: Store["setOpportunityStatus"] = async (opportunityId, status, lostReason) => {
    const { data } = await supabase
      .from("opportunities")
      .update({
        status,
        lost_reason: status === "lost" ? lostReason?.trim() || null : null,
        closed_at: status === "open" ? null : new Date().toISOString(),
      })
      .eq("id", opportunityId)
      .select()
      .single();
    if (data) setState((s) => ({ ...s, opportunities: upsertById(s.opportunities, mapOpportunity(data)) }));
  };

  const deleteOpportunity: Store["deleteOpportunity"] = async (opportunityId) => {
    await supabase.from("opportunities").delete().eq("id", opportunityId);
    setState((s) => ({ ...s, opportunities: s.opportunities.filter((o) => o.id !== opportunityId) }));
  };

  // Moving a lead into the "meeting set" stage from a list / board / dropdown happens BEFORE the meeting is
  // scheduled (the meeting form opens right after). An automation there confirms the meeting, so it has to wait
  // until the meeting exists — it is run by runStageAutomations once the meeting is saved.
  async function waitsForMeeting(contactId: string, stageName: string): Promise<boolean> {
    if (!["נקבעה פגישה", "תואמה פגישה"].some((k) => stageName.includes(k))) return false;
    const { data } = await supabase.from("appointments").select("id").eq("contact_id", contactId).gt("end_at", new Date().toISOString()).limit(1);
    return !(data && data.length);
  }

  const runStageAutomations: Store["runStageAutomations"] = async (contactId) => {
    const { data } = await supabase.from("opportunities").select("pipeline_id, stage_id").eq("contact_id", contactId).eq("status", "open").limit(1).maybeSingle();
    if (data) await runAutomations("stage_change", contactId, { pipelineId: data.pipeline_id, stageId: data.stage_id });
  };

  const moveOpportunity: Store["moveOpportunity"] = async (opportunityId, stageId, opts) => {
    const opp = state.opportunities.find((o) => o.id === opportunityId);
    if (!opp || opp.stageId === stageId) return false;
    // Stage gates: explain what is missing and let the agent fix it, instead of moving.
    const blockDialog = (missing: MissingGate[]) =>
      openGateDialog({
        scope: "deal",
        subjectId: opp.contactId,
        title: state.contacts.find((c) => c.id === opp.contactId)?.name ?? opp.title,
        targetName: stageName,
        missing,
        recheck: () => missingGates(opportunityId, stageId),
        proceed: () => moveOpportunity(opportunityId, stageId),
      });
    const missing = await missingGates(opportunityId, stageId);
    if (missing.length) {
      if (!opts?.quiet) blockDialog(missing);
      return false;
    }
    const pipeline = state.pipelines.find((p) => p.id === opp.pipelineId);
    const target = pipeline?.stages.find((st) => st.id === stageId);
    const stageName = target?.name ?? stageId;

    // A "closed" / "not closed" stage closes the deal with it; any other stage opens it again.
    const { data, error: moveError } = await supabase.from("opportunities").update({ stage_id: stageId, ...outcomePatch(stageOutcome(target), opp.status) }).eq("id", opportunityId).select().single();
    if (moveError) {
      const blocked = parseGateError(moveError.message);
      if (blocked?.length && !opts?.quiet) blockDialog(blocked);
      return false;
    }

    const { data: activityRow } = await supabase
      .from("activities")
      .insert({ org_id: orgId, contact_id: opp.contactId, type: "stage_change", text: `הועבר לשלב "${stageName}"` })
      .select()
      .single();

    setState((s) => ({
      ...s,
      opportunities: data ? s.opportunities.map((o) => (o.id === opportunityId ? mapOpportunity(data) : o)) : s.opportunities,
      activities: activityRow ? upsertById(s.activities, mapActivity(activityRow)) : s.activities,
    }));
    if (!(await waitsForMeeting(opp.contactId, stageName))) await runAutomations("stage_change", opp.contactId, { pipelineId: opp.pipelineId, stageId });
    return true;
  };

  const addNote: Store["addNote"] = async (contactId, text) => {
    const { data } = await supabase.from("activities").insert({ org_id: orgId, contact_id: contactId, type: "note", text }).select().single();
    if (data) setState((s) => ({ ...s, activities: [...s.activities, mapActivity(data)] }));
  };

  const updateNote: Store["updateNote"] = async (activityId, text) => {
    const { data, error } = await supabase.from("activities").update({ text }).eq("id", activityId).eq("type", "note").select().single();
    if (error || !data) throw error ?? new Error("עדכון ההערה נכשל");
    setState((s) => ({ ...s, activities: upsertById(s.activities, mapActivity(data)) }));
  };

  const deleteNote: Store["deleteNote"] = async (activityId) => {
    const { error } = await supabase.from("activities").delete().eq("id", activityId).eq("type", "note");
    if (error) throw error;
    setState((s) => ({ ...s, activities: s.activities.filter((a) => a.id !== activityId) }));
  };

  const addPipeline: Store["addPipeline"] = async (name) => {
    const { data: pipelineRow, error } = await supabase.from("pipelines").insert({ org_id: orgId, name }).select().single();
    if (error || !pipelineRow) throw error;
    const { data: stageRow } = await supabase
      .from("stages")
      .insert({ pipeline_id: pipelineRow.id, name: "חדש", win_probability: 10, position: 0 })
      .select()
      .single();
    const pipeline: Pipeline = { id: pipelineRow.id, name: pipelineRow.name, stages: stageRow ? [mapStage(stageRow)] : [] };
    setState((s) => ({ ...s, pipelines: [...s.pipelines, pipeline] }));
    return pipeline;
  };

  const addStage: Store["addStage"] = async (pipelineId, name) => {
    const pipeline = state.pipelines.find((p) => p.id === pipelineId);
    const position = pipeline ? pipeline.stages.length : 0;
    const { data } = await supabase
      .from("stages")
      .insert({ pipeline_id: pipelineId, name, win_probability: 10, position })
      .select()
      .single();
    if (!data) return;
    const stage = mapStage(data);
    setState((s) => ({
      ...s,
      pipelines: s.pipelines.map((p) => (p.id === pipelineId ? { ...p, stages: [...p.stages, stage] } : p)),
    }));
  };

  const renameStage: Store["renameStage"] = async (pipelineId, stageId, name) => {
    await supabase.from("stages").update({ name }).eq("id", stageId);
    setState((s) => ({
      ...s,
      pipelines: s.pipelines.map((p) =>
        p.id === pipelineId ? { ...p, stages: p.stages.map((st) => (st.id === stageId ? { ...st, name } : st)) } : p
      ),
    }));
  };

  const setStageColor: Store["setStageColor"] = async (pipelineId, stageId, color) => {
    await supabase.from("stages").update({ color }).eq("id", stageId);
    setState((s) => ({
      ...s,
      pipelines: s.pipelines.map((p) => (p.id === pipelineId ? { ...p, stages: p.stages.map((st) => (st.id === stageId ? { ...st, color } : st)) } : p)),
    }));
  };

  const deleteStage: Store["deleteStage"] = async (pipelineId, stageId) => {
    const hasOpportunities = state.opportunities.some((o) => o.pipelineId === pipelineId && o.stageId === stageId);
    if (hasOpportunities) return { ok: false, reason: "יש הזדמנויות פתוחות בשלב הזה — צריך להעביר אותן קודם." };
    const { error } = await supabase.from("stages").delete().eq("id", stageId);
    if (error) return { ok: false, reason: "אין הרשאה למחוק שלב זה." };
    setState((s) => ({
      ...s,
      pipelines: s.pipelines.map((p) => (p.id === pipelineId ? { ...p, stages: p.stages.filter((st) => st.id !== stageId) } : p)),
    }));
    return { ok: true };
  };

  const updateStage: Store["updateStage"] = async (pipelineId, stageId, patch) => {
    const payload: Row = {};
    if (patch.name !== undefined) payload.name = patch.name;
    if (patch.color !== undefined) payload.color = patch.color;
    if (patch.winProbability !== undefined) payload.win_probability = Math.max(0, Math.min(100, Math.round(patch.winProbability)));
    if ("linkObjectTypeId" in patch) payload.link_object_type_id = patch.linkObjectTypeId ?? null;
    if (patch.asksLostReason !== undefined) payload.asks_lost_reason = patch.asksLostReason;
    const { error } = await supabase.from("stages").update(payload).eq("id", stageId);
    if (error) throw error;
    setState((s) => ({
      ...s,
      pipelines: s.pipelines.map((p) =>
        p.id === pipelineId
          ? {
              ...p,
              stages: p.stages.map((st) =>
                st.id === stageId
                  ? {
                      ...st,
                      ...(patch.name !== undefined ? { name: patch.name } : {}),
                      ...(patch.color !== undefined ? { color: patch.color } : {}),
                      ...(patch.winProbability !== undefined ? { winProbability: payload.win_probability } : {}),
                      ...("linkObjectTypeId" in patch ? { linkObjectTypeId: patch.linkObjectTypeId ?? undefined } : {}),
                      ...(patch.asksLostReason !== undefined ? { asksLostReason: patch.asksLostReason } : {}),
                    }
                  : st
              ),
            }
          : p
      ),
    }));
  };

  // Swaps a stage with its neighbour; positions are rewritten for the whole
  // pipeline so gaps or ties never leave the order ambiguous.
  const moveStage: Store["moveStage"] = async (pipelineId, stageId, direction) => {
    const pipeline = state.pipelines.find((p) => p.id === pipelineId);
    if (!pipeline) return;
    const stages = [...pipeline.stages];
    const i = stages.findIndex((st) => st.id === stageId);
    const j = i + direction;
    if (i < 0 || j < 0 || j >= stages.length) return;
    [stages[i], stages[j]] = [stages[j], stages[i]];
    setState((s) => ({ ...s, pipelines: s.pipelines.map((p) => (p.id === pipelineId ? { ...p, stages } : p)) }));
    await Promise.all(stages.map((st, position) => supabase.from("stages").update({ position }).eq("id", st.id)));
  };

  const renamePipeline: Store["renamePipeline"] = async (pipelineId, name) => {
    const { error } = await supabase.from("pipelines").update({ name }).eq("id", pipelineId);
    if (error) throw error;
    setState((s) => ({ ...s, pipelines: s.pipelines.map((p) => (p.id === pipelineId ? { ...p, name } : p)) }));
  };

  const deletePipeline: Store["deletePipeline"] = async (pipelineId) => {
    if (state.pipelines.length <= 1) return { ok: false, reason: "צריך להישאר לפחות פייפליין אחד." };
    if (state.opportunities.some((o) => o.pipelineId === pipelineId)) return { ok: false, reason: "יש בפייפליין הזה עסקאות — צריך להעביר או למחוק אותן קודם." };
    const { error } = await supabase.from("pipelines").delete().eq("id", pipelineId);
    if (error) return { ok: false, reason: "אין הרשאה למחוק פייפליין." };
    setState((s) => ({ ...s, pipelines: s.pipelines.filter((p) => p.id !== pipelineId) }));
    return { ok: true };
  };

  // Telling the assignee about a task handed to them is done by the database (trigger tasks_notify_assigned).

  const addTask: Store["addTask"] = async (t) => {
    const { data, error } = await supabase
      .from("tasks")
      .insert({
        org_id: orgId,
        title: t.title,
        contact_id: t.contactId,
        assignee: t.assignee,
        due_date: t.dueDate,
        due_time: t.dueDate && t.dueTime ? t.dueTime : null,
        template_id: t.templateId ?? null,
        appointment_id: t.appointmentId ?? null,
      })
      .select()
      .single();
    if (error || !data) throw error;
    const task = mapTask(data);
    setState((s) => ({ ...s, tasks: [...s.tasks, task] }));
    return task;
  };

  const toggleTask: Store["toggleTask"] = async (taskId) => {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    const { data } = await supabase.from("tasks").update({ done: !task.done }).eq("id", taskId).select().single();
    if (data) setState((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === taskId ? mapTask(data) : t)) }));
  };

  const updateTask: Store["updateTask"] = async (taskId, patch) => {
    const row: Row = {};
    if (patch.title !== undefined) row.title = patch.title;
    if (patch.assignee !== undefined) row.assignee = patch.assignee;
    if (patch.dueDate !== undefined) row.due_date = patch.dueDate;
    // A time of day only makes sense with a date.
    if (patch.dueTime !== undefined || patch.dueDate === null) row.due_time = patch.dueDate === null ? null : patch.dueTime;
    if (patch.contactId !== undefined) row.contact_id = patch.contactId;
    const { data } = await supabase.from("tasks").update(row).eq("id", taskId).select().single();
    if (data) {
      setState((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === taskId ? mapTask(data) : t)) }));
    }
  };

  const deleteTask: Store["deleteTask"] = async (taskId) => {
    await supabase.from("tasks").delete().eq("id", taskId);
    setState((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== taskId) }));
  };

  const addFieldDef: Store["addFieldDef"] = async (name) => {
    if (state.fieldDefs.includes(name)) return;
    const { data } = await supabase
      .from("contact_field_defs")
      .insert({ org_id: orgId, name, position: state.leadFields.length })
      .select()
      .single();
    setState((s) =>
      s.fieldDefs.includes(name) ? s : { ...s, fieldDefs: [...s.fieldDefs, name], leadFields: data ? [...s.leadFields, mapLeadField(data)] : s.leadFields }
    );
  };

  const removeFieldDef: Store["removeFieldDef"] = async (name) => {
    await supabase.from("contact_field_defs").delete().eq("org_id", orgId).eq("name", name);
    setState((s) => ({ ...s, fieldDefs: s.fieldDefs.filter((f) => f !== name), leadFields: s.leadFields.filter((f) => f.key !== name) }));
  };

  // A lead field's name is its key in every lead's data, so it is fixed once
  // created; options store their label (value = label).
  const saveLeadField: Store["saveLeadField"] = async (f) => {
    const row = {
      org_id: orgId,
      name: f.id ? undefined : f.label.trim(),
      type: f.type,
      options: f.options.map((o) => ({ ...o, value: o.label })),
      position: f.position,
      section: f.section ?? null,
      show_in_list: f.showInList,
    };
    const res = f.id
      ? await supabase.from("contact_field_defs").update(row).eq("id", f.id).select().single()
      : await supabase.from("contact_field_defs").insert(row).select().single();
    if (res.error || !res.data) throw res.error ?? new Error("שמירת השדה נכשלה");
    const saved = mapLeadField(res.data);
    setState((s) => ({
      ...s,
      leadFields: upsertById(s.leadFields, saved).sort((a, b) => a.position - b.position),
      fieldDefs: s.fieldDefs.includes(saved.key) ? s.fieldDefs : [...s.fieldDefs, saved.key],
    }));
    return saved;
  };

  const addAppointmentType: Store["addAppointmentType"] = async (name, durationMinutes) => {
    const { data } = await supabase
      .from("appointment_types")
      .insert({ org_id: orgId, name, duration_minutes: durationMinutes })
      .select()
      .single();
    if (data) setState((s) => ({ ...s, appointmentTypes: [...s.appointmentTypes, mapAppointmentType(data)] }));
  };

  // Only one type is offered on the lead's booking page, so enabling one
  // disables the others.
  const setAppointmentTypeOwner: Store["setAppointmentTypeOwner"] = async (id, email) => {
    await supabase.from("appointment_types").update({ default_owner_email: email }).eq("id", id);
    setState((s) => ({ ...s, appointmentTypes: s.appointmentTypes.map((t) => (t.id === id ? { ...t, defaultOwnerEmail: email ?? undefined } : t)) }));
  };

  const setAppointmentTypePublic: Store["setAppointmentTypePublic"] = async (id, publicBooking) => {
    if (publicBooking) await supabase.from("appointment_types").update({ public_booking: false }).eq("org_id", orgId).neq("id", id);
    await supabase.from("appointment_types").update({ public_booking: publicBooking }).eq("id", id);
    setState((s) => ({
      ...s,
      appointmentTypes: s.appointmentTypes.map((t) =>
        t.id === id ? { ...t, publicBooking } : publicBooking ? { ...t, publicBooking: false } : t
      ),
    }));
  };

  const addAppointment: Store["addAppointment"] = async (a) => {
    const { data, error } = await supabase
      .from("appointments")
      .insert({ org_id: orgId, contact_id: a.contactId, type_id: a.typeId, title: a.title, start_at: a.startAt, end_at: a.endAt, notes: a.notes })
      .select()
      .single();
    if (error || !data) throw error;
    const appointment = mapAppointment(data);
    setState((s) => ({ ...s, appointments: [...s.appointments, appointment] }));
    return appointment;
  };

  const updateAppointment: Store["updateAppointment"] = async (id, patch) => {
    const payload: Row = {};
    if (patch.title !== undefined) payload.title = patch.title;
    if (patch.startAt !== undefined) payload.start_at = patch.startAt;
    if (patch.endAt !== undefined) payload.end_at = patch.endAt;
    if (patch.notes !== undefined) payload.notes = patch.notes;
    const { data } = await supabase.from("appointments").update(payload).eq("id", id).select().single();
    if (data) setState((s) => ({ ...s, appointments: s.appointments.map((a) => (a.id === id ? mapAppointment(data) : a)) }));
  };

  // Cancelling a meeting also cancels what was lined up for it: the pending
  // reminder messages and the reminder tasks. The lead's timeline records it.
  const deleteAppointment: Store["deleteAppointment"] = async (id) => {
    const appointment = state.appointments.find((a) => a.id === id);
    await supabase.from("scheduled_messages").update({ status: "cancelled" }).eq("appointment_id", id).eq("status", "pending");
    await supabase.from("tasks").delete().eq("appointment_id", id).eq("done", false);
    const { error } = await supabase.from("appointments").delete().eq("id", id);
    if (error) throw error;
    setState((s) => ({
      ...s,
      appointments: s.appointments.filter((a) => a.id !== id),
      scheduledMessages: s.scheduledMessages.map((m) => (m.appointmentId === id && m.status === "pending" ? { ...m, status: "cancelled" as const } : m)),
      tasks: s.tasks.filter((t) => !(t.appointmentId === id && !t.done)),
    }));
    if (appointment?.contactId) {
      const when = new Date(appointment.startAt).toLocaleString("he-IL", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      await addNote(appointment.contactId, `❌ הפגישה בוטלה: ${appointment.title} (${when})`);
    }
  };

  const setAvailability: Store["setAvailability"] = async (rules) => {
    await supabase.from("availability_rules").delete().eq("org_id", orgId);
    if (rules.length) {
      await supabase
        .from("availability_rules")
        .insert(rules.map((r) => ({ org_id: orgId, day: r.day, start_time: r.startTime, end_time: r.endTime })));
    }
    setState((s) => ({ ...s, availability: rules }));
  };

  const addForm: Store["addForm"] = async (name, fields) => {
    const { data: formRow, error } = await supabase.from("forms").insert({ org_id: orgId, name }).select().single();
    if (error || !formRow) throw error;
    const { data: fieldRows } = await supabase
      .from("form_fields")
      .insert(fields.map((f, i) => ({ form_id: formRow.id, key: f.key, label: f.label, type: f.type, required: f.required, position: i })))
      .select();
    const form = mapForm(formRow, fieldRows ?? []);
    setState((s) => ({ ...s, forms: [...s.forms, form] }));
    return form;
  };

  const updateForm: Store["updateForm"] = async (id, patch) => {
    if (patch.name !== undefined) await supabase.from("forms").update({ name: patch.name }).eq("id", id);
    if (patch.fields !== undefined) {
      await supabase.from("form_fields").delete().eq("form_id", id);
      await supabase
        .from("form_fields")
        .insert(patch.fields.map((f, i) => ({ form_id: id, key: f.key, label: f.label, type: f.type, required: f.required, position: i })));
    }
    setState((s) => ({ ...s, forms: s.forms.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));
  };

  const deleteForm: Store["deleteForm"] = async (id) => {
    await supabase.from("forms").delete().eq("id", id);
    setState((s) => ({ ...s, forms: s.forms.filter((f) => f.id !== id) }));
  };

  const submitForm: Store["submitForm"] = async (formId, values) => {
    const form = state.forms.find((f) => f.id === formId);
    if (!form) return null;
    const nameField = form.fields.find((f) => f.key === "name");
    const name = (nameField ? values[nameField.key] : values["name"])?.trim();
    if (!name) return null;
    const phoneField = form.fields.find((f) => f.type === "phone");
    const emailField = form.fields.find((f) => f.type === "email");
    const extraFields: Record<string, string> = {};
    form.fields.forEach((f) => {
      if (f === nameField || f === phoneField || f === emailField) return;
      if (values[f.key]?.trim()) extraFields[f.label] = values[f.key].trim();
    });
    const contact = await addContact({
      name,
      phone: phoneField ? values[phoneField.key]?.trim() || undefined : undefined,
      email: emailField ? values[emailField.key]?.trim() || undefined : undefined,
      source: form.name,
      runAutomations: true,
    });
    if (Object.keys(extraFields).length) await updateContactFields(contact.id, extraFields);
    return contact;
  };

  const addMember: Store["addMember"] = async (name, email, role) => {
    const { data } = await supabase
      .from("invitations")
      .insert({ org_id: orgId, email, role, name, invited_by: userId })
      .select()
      .single();
    if (data) {
      setState((s) => ({
        ...s,
        members: [
          ...s.members,
          { id: `inv:${data.id}`, name: data.name || data.email, email: data.email, role: data.role, status: "invited", createdAt: data.created_at },
        ],
      }));
    }
  };

  const updateMemberRole: Store["updateMemberRole"] = async (id, role) => {
    if (id.startsWith("mem:")) {
      await supabase.from("memberships").update({ role }).eq("id", id.slice(4));
    } else if (id.startsWith("inv:")) {
      await supabase.from("invitations").update({ role }).eq("id", id.slice(4));
    }
    setState((s) => ({ ...s, members: s.members.map((m) => (m.id === id ? { ...m, role } : m)) }));
  };

  const setMemberCalendarColor: Store["setMemberCalendarColor"] = async (id, color) => {
    await apiPost("/api/team/calendar-color", { membershipId: id.slice(4), color });
    setState((s) => ({ ...s, members: s.members.map((m) => (m.id === id ? { ...m, calendarColor: color ?? undefined } : m)) }));
  };

  const saveRole: Store["saveRole"] = async (r) => {
    const row = {
      org_id: orgId,
      name: r.name,
      leads_scope: r.leadsScope,
      meetings_scope: r.meetingsScope,
      tasks_scope: r.tasksScope,
      object_access: r.objectAccess,
      can_assign_leads: r.canAssignLeads,
      can_edit_campaign: r.canEditCampaign,
      can_delete_leads: r.canDeleteLeads,
      features: r.features ?? null,
      position: r.position,
    };
    const res = r.id ? await supabase.from("roles").update(row).eq("id", r.id).select().single() : await supabase.from("roles").insert(row).select().single();
    if (res.error || !res.data) throw res.error ?? new Error("שמירת התפקיד נכשלה");
    const saved = mapRole(res.data);
    setState((s) => ({ ...s, roles: upsertById(s.roles, saved) }));
    return saved;
  };

  const deleteRole: Store["deleteRole"] = async (id) => {
    await supabase.from("roles").delete().eq("id", id);
    setState((s) => ({ ...s, roles: s.roles.filter((r) => r.id !== id), members: s.members.map((m) => (m.roleId === id ? { ...m, roleId: undefined } : m)) }));
  };

  const setMemberRoleId: Store["setMemberRoleId"] = async (id, roleId) => {
    const table = id.startsWith("mem:") ? "memberships" : "invitations";
    const { error } = await supabase.from(table).update({ role_id: roleId }).eq("id", id.slice(4));
    if (error) throw error;
    setState((s) => ({ ...s, members: s.members.map((m) => (m.id === id ? { ...m, roleId: roleId ?? undefined } : m)) }));
  };

  const removeMember: Store["removeMember"] = async (id) => {
    if (id === state.currentMemberId) return;
    if (id.startsWith("mem:")) {
      await supabase.from("memberships").delete().eq("id", id.slice(4));
    } else if (id.startsWith("inv:")) {
      await supabase.from("invitations").delete().eq("id", id.slice(4));
    }
    setState((s) => ({ ...s, members: s.members.filter((m) => m.id !== id) }));
  };

  const addAutomation: Store["addAutomation"] = async (a) => {
    const { data, error } = await supabase
      .from("automations")
      .insert({
        org_id: orgId,
        name: a.name,
        active: true,
        trigger_type: a.trigger.type,
        trigger_pipeline_id: a.trigger.pipelineId,
        trigger_stage_id: a.trigger.stageId,
        trigger_tag: a.trigger.tag,
        trigger_source: a.trigger.source ?? null,
        trigger_status: a.trigger.status ?? null,
        trigger_object_type_id: a.trigger.objectTypeId ?? null,
        trigger_field: a.trigger.field ?? null,
        trigger_value: a.trigger.value ?? null,
      })
      .select()
      .single();
    if (error || !data) throw error;
    const automation = mapAutomation(data, []);
    setState((s) => ({ ...s, automations: [...s.automations, automation] }));
    return automation;
  };

  const updateAutomation: Store["updateAutomation"] = async (id, patch) => {
    const payload: Row = {};
    if (patch.name !== undefined) payload.name = patch.name;
    if (patch.active !== undefined) payload.active = patch.active;
    if (patch.stopOnReply !== undefined) payload.stop_on_reply = patch.stopOnReply;
    if (patch.confirmBeforeSend !== undefined) payload.confirm_before_send = patch.confirmBeforeSend;
    if (patch.trigger !== undefined) {
      payload.trigger_type = patch.trigger.type;
      payload.trigger_pipeline_id = patch.trigger.pipelineId ?? null;
      payload.trigger_stage_id = patch.trigger.stageId ?? null;
      payload.trigger_tag = patch.trigger.tag ?? null;
      payload.trigger_source = patch.trigger.source ?? null;
      payload.trigger_status = patch.trigger.status ?? null;
      payload.trigger_object_type_id = patch.trigger.objectTypeId ?? null;
      payload.trigger_field = patch.trigger.field ?? null;
      payload.trigger_value = patch.trigger.value ?? null;
    }
    await supabase.from("automations").update(payload).eq("id", id);
    setState((s) => ({ ...s, automations: s.automations.map((a) => (a.id === id ? { ...a, ...patch } : a)) }));
  };

  const deleteAutomation: Store["deleteAutomation"] = async (id) => {
    await supabase.from("automations").delete().eq("id", id);
    setState((s) => ({ ...s, automations: s.automations.filter((a) => a.id !== id) }));
  };

  const addAutomationStep: Store["addAutomationStep"] = async (automationId, step) => {
    const automation = state.automations.find((a) => a.id === automationId);
    const position = automation ? automation.steps.length : 0;
    const { data } = await supabase
      .from("automation_steps")
      .insert({
        automation_id: automationId,
        type: step.type,
        message: step.message,
        channel_id: step.channelId || null,
        template_name: step.templateName || null,
        template_language: step.templateLanguage || null,
        template_params: step.templateParams ?? [],
        template_button_param: step.templateButtonParam || null,
        sender: step.sender ?? "channel",
        ...(step.channelMode ? { channel_mode: step.channelMode } : {}),
        ...(step.fallback ? { fallback: step.fallback } : {}),
        message_template_id: step.messageTemplateId || null,
        wait_minutes: step.waitMinutes,
        tag: step.tag,
        notify_text: step.notifyText,
        field_key: step.fieldKey ?? null,
        field_value: step.fieldValue ?? null,
        task_title: step.taskTitle ?? null,
        task_due_days: step.taskDueDays ?? null,
        position,
      })
      .select()
      .single();
    if (!data) return;
    const newStep = mapAutomationStep(data);
    setState((s) => ({
      ...s,
      automations: s.automations.map((a) => (a.id === automationId ? { ...a, steps: [...a.steps, newStep] } : a)),
    }));
  };

  const removeAutomationStep: Store["removeAutomationStep"] = async (automationId, stepId) => {
    await supabase.from("automation_steps").delete().eq("id", stepId);
    setState((s) => ({
      ...s,
      automations: s.automations.map((a) =>
        a.id === automationId ? { ...a, steps: a.steps.filter((st) => st.id !== stepId) } : a
      ),
    }));
  };

  const markNotificationRead: Store["markNotificationRead"] = async (id) => {
    await supabase.from("notifications").update({ read: true }).eq("id", id);
    setState((s) => ({ ...s, notifications: s.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)) }));
  };

  const markAllNotificationsRead: Store["markAllNotificationsRead"] = async () => {
    const unreadIds = state.notifications.filter((n) => !n.read).map((n) => n.id);
    if (unreadIds.length === 0) return;
    await supabase.from("notifications").update({ read: true }).in("id", unreadIds);
    setState((s) => ({ ...s, notifications: s.notifications.map((n) => ({ ...n, read: true })) }));
  };


  /* ------------------------------- marketing ------------------------------- */

  const addCampaign: Store["addCampaign"] = async (c) => {
    const { data, error } = await supabase
      .from("campaigns")
      .insert({ org_id: orgId, name: c.name, platform: c.platform, agency: c.agency || null })
      .select()
      .single();
    if (error || !data) throw error ?? new Error("יצירת הקמפיין נכשלה");
    const campaign = mapCampaign(data);
    setState((s) => ({ ...s, campaigns: upsertById(s.campaigns, campaign) }));
    return campaign;
  };

  const updateCampaign: Store["updateCampaign"] = async (id, patch) => {
    const payload: Row = {};
    if (patch.name !== undefined) payload.name = patch.name;
    if (patch.platform !== undefined) payload.platform = patch.platform;
    if ("agency" in patch) payload.agency = patch.agency || null;
    if (patch.archived !== undefined) payload.archived = patch.archived;
    const { data } = await supabase.from("campaigns").update(payload).eq("id", id).select().single();
    if (data) setState((s) => ({ ...s, campaigns: upsertById(s.campaigns, mapCampaign(data)) }));
  };

  const deleteCampaign: Store["deleteCampaign"] = async (id) => {
    const { error } = await supabase.from("campaigns").delete().eq("id", id);
    if (error) throw error;
    setState((s) => ({
      ...s,
      campaigns: s.campaigns.filter((c) => c.id !== id),
      campaignSpend: s.campaignSpend.filter((x) => x.campaignId !== id),
      contacts: s.contacts.map((c) => (c.campaignId === id ? { ...c, campaignId: undefined } : c)),
    }));
  };

  const mergeCampaigns: Store["mergeCampaigns"] = async (sourceId, targetId) => {
    const { error } = await supabase.rpc("merge_campaigns", { p_source: sourceId, p_target: targetId });
    if (error) throw error;
    const spend = await fetchAll("campaign_spend");
    setState((s) => ({
      ...s,
      campaigns: s.campaigns.filter((c) => c.id !== sourceId),
      campaignSpend: spend.data.map(mapCampaignSpend),
      contacts: s.contacts.map((c) => (c.campaignId === sourceId ? { ...c, campaignId: targetId } : c)),
    }));
  };

  const setSpend: Store["setSpend"] = async (campaignId, day, amount, source = "manual") => {
    if (amount === null) {
      await supabase.from("campaign_spend").delete().eq("campaign_id", campaignId).eq("day", day).eq("source", source);
      setState((s) => ({
        ...s,
        campaignSpend: s.campaignSpend.filter((x) => !(x.campaignId === campaignId && x.day === day && x.source === source)),
      }));
      return;
    }
    const { data, error } = await supabase
      .from("campaign_spend")
      .upsert({ org_id: orgId, campaign_id: campaignId, day, amount, source }, { onConflict: "campaign_id,day,source" })
      .select()
      .single();
    if (error || !data) throw error ?? new Error("שמירת ההוצאה נכשלה");
    setState((s) => ({ ...s, campaignSpend: upsertById(s.campaignSpend, mapCampaignSpend(data)) }));
  };

  const importSpend: Store["importSpend"] = async (rows, source = "csv") => {
    if (!rows.length) return 0;
    const { data, error } = await supabase
      .from("campaign_spend")
      .upsert(
        rows.map((r) => ({ org_id: orgId, campaign_id: r.campaignId, day: r.day, amount: r.amount, source })),
        { onConflict: "campaign_id,day,source" }
      )
      .select();
    if (error) throw error;
    const saved = (data ?? []).map(mapCampaignSpend);
    setState((s) => ({ ...s, campaignSpend: saved.reduce((acc, x) => upsertById(acc, x), s.campaignSpend) }));
    return saved.length;
  };

  const addLeadSource: Store["addLeadSource"] = async (l) => {
    const { data, error } = await supabase
      .from("lead_sources")
      .insert({
        org_id: orgId,
        name: l.name,
        default_platform: l.defaultPlatform || null,
        default_agency: l.defaultAgency || null,
        default_campaign_id: l.defaultCampaignId || null,
      })
      .select()
      .single();
    if (error || !data) throw error ?? new Error("יצירת מקור הלידים נכשלה");
    const source = mapLeadSource(data);
    setState((s) => ({ ...s, leadSources: upsertById(s.leadSources, source) }));
    return source;
  };

  const updateLeadSource: Store["updateLeadSource"] = async (id, patch) => {
    const payload: Row = {};
    if (patch.name !== undefined) payload.name = patch.name;
    if ("defaultPlatform" in patch) payload.default_platform = patch.defaultPlatform || null;
    if ("defaultAgency" in patch) payload.default_agency = patch.defaultAgency || null;
    if ("defaultCampaignId" in patch) payload.default_campaign_id = patch.defaultCampaignId || null;
    if (patch.active !== undefined) payload.active = patch.active;
    const { data } = await supabase.from("lead_sources").update(payload).eq("id", id).select().single();
    if (data) setState((s) => ({ ...s, leadSources: upsertById(s.leadSources, mapLeadSource(data)) }));
  };

  const deleteLeadSource: Store["deleteLeadSource"] = async (id) => {
    await supabase.from("lead_sources").delete().eq("id", id);
    setState((s) => ({ ...s, leadSources: s.leadSources.filter((x) => x.id !== id) }));
  };


  const addMessageTemplate: Store["addMessageTemplate"] = async (t) => {
    const position = Math.max(-1, ...state.messageTemplates.map((x) => x.position)) + 1;
    const { data, error } = await supabase
      .from("message_templates")
      .insert({ org_id: orgId, name: t.name, body: t.body, quick_action: t.quickAction || null, position })
      .select()
      .single();
    if (error || !data) throw error ?? new Error("שמירת ההודעה נכשלה");
    const template = mapMessageTemplate(data);
    setState((s) => ({ ...s, messageTemplates: [...s.messageTemplates, template] }));
    return template;
  };

  const updateMessageTemplate: Store["updateMessageTemplate"] = async (id, patch) => {
    const payload: Row = {};
    if (patch.name !== undefined) payload.name = patch.name;
    if (patch.body !== undefined) payload.body = patch.body;
    if ("quickAction" in patch) payload.quick_action = patch.quickAction || null;
    if (patch.position !== undefined) payload.position = patch.position;
    if ("attachment" in patch) {
      payload.attachment_url = patch.attachment?.url ?? null;
      payload.attachment_type = patch.attachment?.type ?? null;
      payload.attachment_name = patch.attachment?.name ?? null;
    }
    const { data, error } = await supabase.from("message_templates").update(payload).eq("id", id).select().single();
    if (error) throw error;
    if (data) setState((s) => ({ ...s, messageTemplates: upsertById(s.messageTemplates, mapMessageTemplate(data)) }));
  };

  const deleteMessageTemplate: Store["deleteMessageTemplate"] = async (id) => {
    await supabase.from("message_templates").delete().eq("id", id);
    setState((s) => ({ ...s, messageTemplates: s.messageTemplates.filter((t) => t.id !== id) }));
  };


  const addDocumentTemplate: Store["addDocumentTemplate"] = async (t) => {
    const position = Math.max(-1, ...state.documentTemplates.map((x) => x.position)) + 1;
    const { data, error } = await supabase
      .from("document_templates")
      .insert({
        org_id: orgId,
        name: t.name,
        title: t.title,
        logo_url: t.logoUrl ?? null,
        cover_image_url: t.coverImageUrl ?? null,
        accent_color: t.accentColor,
        sections: t.sections,
        signer_fields: t.signerFields,
        expiry_days: t.expiryDays ?? null,
        default_value: t.defaultValue ?? null,
        position,
      })
      .select()
      .single();
    if (error || !data) throw error ?? new Error("שמירת התבנית נכשלה");
    const template = mapDocumentTemplate(data);
    setState((s) => ({ ...s, documentTemplates: [...s.documentTemplates, template] }));
    return template;
  };

  const updateDocumentTemplate: Store["updateDocumentTemplate"] = async (id, t) => {
    const { data, error } = await supabase
      .from("document_templates")
      .update({
        name: t.name,
        title: t.title,
        logo_url: t.logoUrl ?? null,
        cover_image_url: t.coverImageUrl ?? null,
        accent_color: t.accentColor,
        sections: t.sections,
        signer_fields: t.signerFields,
        expiry_days: t.expiryDays ?? null,
        default_value: t.defaultValue ?? null,
      })
      .eq("id", id)
      .select()
      .single();
    if (error) throw error;
    if (data) setState((s) => ({ ...s, documentTemplates: upsertById(s.documentTemplates, mapDocumentTemplate(data)) }));
  };

  const deleteDocumentTemplate: Store["deleteDocumentTemplate"] = async (id) => {
    await supabase.from("document_templates").delete().eq("id", id);
    setState((s) => ({ ...s, documentTemplates: s.documentTemplates.filter((t) => t.id !== id) }));
  };

  const createDocument: Store["createDocument"] = async (d) => {
    const { data, error } = await supabase
      .from("documents")
      .insert({
        org_id: orgId,
        template_id: d.templateId ?? null,
        contact_id: d.contactId,
        title: d.title,
        cover: coverRow(d.cover),
        sections: d.sections,
        signer_fields: d.signerFields,
        value: d.value ?? null,
        expires_at: d.expiresAt ?? null,
      })
      .select()
      .single();
    if (error || !data) throw error ?? new Error("יצירת המסמך נכשלה");
    const doc = mapDocument(data);
    setState((s) => ({ ...s, documents: upsertById(s.documents, doc) }));
    await supabase.from("activities").insert({ org_id: orgId, contact_id: d.contactId, type: "note", text: `📄 נוצר מסמך לחתימה: ${d.title}` });
    return doc;
  };

  const updateDocument: Store["updateDocument"] = async (id, patch) => {
    const payload: Row = {};
    if (patch.title !== undefined) payload.title = patch.title;
    if (patch.cover !== undefined) payload.cover = coverRow(patch.cover);
    if (patch.sections !== undefined) payload.sections = patch.sections;
    if (patch.signerFields !== undefined) payload.signer_fields = patch.signerFields;
    if ("value" in patch) payload.value = patch.value ?? null;
    if ("expiresAt" in patch) payload.expires_at = patch.expiresAt ?? null;
    if (patch.status === "void") payload.status = "void";
    const { data, error } = await supabase.from("documents").update(payload).eq("id", id).select().single();
    if (error) throw error;
    if (data) setState((s) => ({ ...s, documents: upsertById(s.documents, mapDocument(data)) }));
  };

  const loadDocumentViews: Store["loadDocumentViews"] = async (documentId) => {
    const { data } = await supabase.from("document_views").select("*").eq("document_id", documentId).order("started_at", { ascending: false });
    return (data ?? []).map((v: Row) => ({
      id: v.id,
      startedAt: v.started_at,
      lastSeenAt: v.last_seen_at,
      seconds: v.seconds,
      sections: v.sections ?? {},
      device: v.device ?? undefined,
    }));
  };

  const addObjectType: Store["addObjectType"] = async (t) => {
    const position = Math.max(-1, ...state.objectTypes.map((x) => x.position)) + 1;
    const { data, error } = await supabase
      .from("object_types")
      .insert({ org_id: orgId, name: t.name, singular: t.singular, icon: t.icon ?? null, position, title_field: t.titleField ?? null, stage_field: t.stageField ?? null })
      .select()
      .single();
    if (error || !data) throw error ?? new Error("יצירת האובייקט נכשלה");
    let fieldRows: Row[] = [];
    if (t.fields.length) {
      const res = await supabase
        .from("object_fields")
        .insert(t.fields.map((f, i) => ({ org_id: orgId, ...fieldRow({ ...f, objectTypeId: data.id, position: i }) })))
        .select();
      if (res.error) throw res.error;
      fieldRows = res.data ?? [];
    }
    const type = mapObjectType(data, fieldRows);
    setState((s) => ({ ...s, objectTypes: [...s.objectTypes, type] }));
    return type;
  };

  const updateObjectType: Store["updateObjectType"] = async (id, patch) => {
    const payload: Row = {};
    if (patch.name !== undefined) payload.name = patch.name;
    if (patch.singular !== undefined) payload.singular = patch.singular;
    if ("icon" in patch) payload.icon = patch.icon ?? null;
    if ("categoryId" in patch) payload.category_id = patch.categoryId ?? null;
    if ("titleField" in patch) payload.title_field = patch.titleField ?? null;
    if ("stageField" in patch) payload.stage_field = patch.stageField ?? null;
    if (patch.position !== undefined) payload.position = patch.position;
    const { error } = await supabase.from("object_types").update(payload).eq("id", id);
    if (error) throw error;
    setState((s) => ({ ...s, objectTypes: s.objectTypes.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
  };

  const deleteObjectType: Store["deleteObjectType"] = async (id) => {
    const { error } = await supabase.from("object_types").delete().eq("id", id);
    if (error) throw error;
    setState((s) => ({ ...s, objectTypes: s.objectTypes.filter((t) => t.id !== id) }));
  };

  const addObjectCategory: Store["addObjectCategory"] = async (name, icon) => {
    const position = Math.max(-1, ...state.objectCategories.map((x) => x.position)) + 1;
    const { data, error } = await supabase.from("object_categories").insert({ org_id: orgId, name, icon: icon ?? null, position }).select().single();
    if (error || !data) throw error ?? new Error("יצירת הקטגוריה נכשלה");
    const category: ObjectCategory = { id: data.id, name: data.name, icon: data.icon ?? undefined, position: data.position };
    setState((s) => ({ ...s, objectCategories: [...s.objectCategories, category] }));
    return category;
  };

  const updateObjectCategory: Store["updateObjectCategory"] = async (id, patch) => {
    const payload: Row = {};
    if (patch.name !== undefined) payload.name = patch.name;
    if ("icon" in patch) payload.icon = patch.icon ?? null;
    if (patch.position !== undefined) payload.position = patch.position;
    const { error } = await supabase.from("object_categories").update(payload).eq("id", id);
    if (error) throw error;
    setState((s) => ({ ...s, objectCategories: s.objectCategories.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
  };

  // Its objects stay (the database releases them); they just go back to the loose list.
  const deleteObjectCategory: Store["deleteObjectCategory"] = async (id) => {
    const { error } = await supabase.from("object_categories").delete().eq("id", id);
    if (error) throw error;
    setState((s) => ({
      ...s,
      objectCategories: s.objectCategories.filter((c) => c.id !== id),
      objectTypes: s.objectTypes.map((t) => (t.categoryId === id ? { ...t, categoryId: undefined } : t)),
    }));
  };

  const saveObjectField: Store["saveObjectField"] = async (f) => {
    const row = { org_id: orgId, ...fieldRow(f) };
    const res = f.id
      ? await supabase.from("object_fields").update(row).eq("id", f.id).select().single()
      : await supabase.from("object_fields").insert(row).select().single();
    if (res.error || !res.data) throw res.error ?? new Error("שמירת השדה נכשלה");
    const saved = mapObjectField(res.data);
    setState((s) => ({
      ...s,
      objectTypes: s.objectTypes.map((t) =>
        t.id === saved.objectTypeId ? { ...t, fields: upsertById(t.fields, saved).sort((a, b) => a.position - b.position) } : t
      ),
    }));
    return saved;
  };

  const deleteObjectField: Store["deleteObjectField"] = async (field) => {
    const { error } = await supabase.from("object_fields").delete().eq("id", field.id);
    if (error) throw error;
    setState((s) => ({
      ...s,
      objectTypes: s.objectTypes.map((t) => (t.id === field.objectTypeId ? { ...t, fields: t.fields.filter((x) => x.id !== field.id) } : t)),
    }));
  };

  // Files sent with ready-made messages; public, so WhatsApp can fetch them.
  const uploadMedia: Store["uploadMedia"] = async (file) => {
    const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")).toLowerCase() : "";
    const path = `${orgId}/${crypto.randomUUID()}${ext}`;
    const { error } = await supabase.storage.from("media").upload(path, file, { contentType: file.type || undefined });
    if (error) throw error;
    return supabase.storage.from("media").getPublicUrl(path).data.publicUrl;
  };

  const setMeetingReminders: Store["setMeetingReminders"] = async (on) => {
    await apiPost("/api/org/settings", { meetingReminders: on });
    setState((s) => ({ ...s, meetingReminders: on }));
  };

  const dismissDraft: Store["dismissDraft"] = () => setState((s) => ({ ...s, pendingDrafts: s.pendingDrafts.slice(1) }));

  const setAfterMeetingChannel: Store["setAfterMeetingChannel"] = async (channelId) => {
    await apiPost("/api/org/settings", { afterMeetingChannelId: channelId });
    setState((s) => ({ ...s, afterMeetingChannelId: channelId || undefined }));
  };

  const setMergeRepeatLeads: Store["setMergeRepeatLeads"] = async (on) => {
    await apiPost("/api/org/settings", { mergeRepeatLeads: on });
    setState((s) => ({ ...s, mergeRepeatLeads: on }));
  };

  const setCompanySignature: Store["setCompanySignature"] = async (sig) => {
    await apiPost("/api/org/settings", { companySignature: sig });
    setState((s) => ({ ...s, companySignature: sig ?? undefined }));
  };

  const setLostReasons: Store["setLostReasons"] = async (reasons) => {
    await apiPost("/api/org/settings", { lostReasons: reasons });
    setState((s) => ({ ...s, lostReasons: reasons }));
  };

  const addScheduledMessages: Store["addScheduledMessages"] = (rows) => {
    const mapped = rows.map(mapScheduledMessage);
    setState((s) => ({ ...s, scheduledMessages: mapped.reduce((acc, m) => upsertById(acc, m), s.scheduledMessages) }));
  };

  const cancelScheduledMessage: Store["cancelScheduledMessage"] = async (id) => {
    const { data } = await supabase.from("scheduled_messages").update({ status: "cancelled" }).eq("id", id).eq("status", "pending").select().single();
    if (data) setState((s) => ({ ...s, scheduledMessages: upsertById(s.scheduledMessages, mapScheduledMessage(data)) }));
  };


  // Handling status. Changing it is what "status changed to X" automations
  // fire on (e.g. "no answer 2" → send the second no-answer message).
  const setHandlingStatus: Store["setHandlingStatus"] = async (contactId, status) => {
    const { data } = await supabase.from("contacts").update({ handling_status: status }).eq("id", contactId).select().single();
    if (!data) return;
    setState((s) => ({ ...s, contacts: s.contacts.map((c) => (c.id === contactId ? mapContact(data) : c)) }));
    if (status) await runAutomations("status_changed", contactId, { status });
  };

  const reloadLeadStatuses = async () => {
    const { data } = await supabase.from("lead_statuses").select("*").order("position");
    setState((s) => ({ ...s, leadStatuses: (data ?? []).map((r: Row) => ({ id: r.id, name: r.name, position: r.position, color: r.color ?? undefined })) }));
  };

  const addLeadStatus: Store["addLeadStatus"] = async (name) => {
    const position = Math.max(-1, ...state.leadStatuses.map((x) => x.position)) + 1;
    await supabase.from("lead_statuses").insert({ org_id: orgId, name, position });
    await reloadLeadStatuses();
  };

  const renameLeadStatus: Store["renameLeadStatus"] = async (id, name) => {
    const old = state.leadStatuses.find((x) => x.id === id);
    await supabase.from("lead_statuses").update({ name }).eq("id", id);
    // Leads in the old status move with it.
    if (old) await supabase.from("contacts").update({ handling_status: name }).eq("org_id", orgId).eq("handling_status", old.name);
    setState((s) => ({ ...s, contacts: s.contacts.map((c) => (old && c.handlingStatus === old.name ? { ...c, handlingStatus: name } : c)) }));
    await reloadLeadStatuses();
  };

  const setLeadStatusColor: Store["setLeadStatusColor"] = async (id, color) => {
    await supabase.from("lead_statuses").update({ color }).eq("id", id);
    setState((s) => ({ ...s, leadStatuses: s.leadStatuses.map((x) => (x.id === id ? { ...x, color } : x)) }));
  };

  const deleteLeadStatus: Store["deleteLeadStatus"] = async (id) => {
    await supabase.from("lead_statuses").delete().eq("id", id);
    await reloadLeadStatuses();
  };

  const moveLeadStatus: Store["moveLeadStatus"] = async (id, direction) => {
    const list = [...state.leadStatuses].sort((a, b) => a.position - b.position);
    const i = list.findIndex((x) => x.id === id);
    const j = i + direction;
    if (i < 0 || j < 0 || j >= list.length) return;
    await Promise.all([
      supabase.from("lead_statuses").update({ position: list[j].position }).eq("id", list[i].id),
      supabase.from("lead_statuses").update({ position: list[i].position }).eq("id", list[j].id),
    ]);
    await reloadLeadStatuses();
  };

  return (
    <StoreContext.Provider
      value={{
        ...state,
        loading,
        orgId,
        addContact,
        getContact,
        updateContact,
        deleteContact,
        updateContactFields,
        addTag,
        removeTag,
        importContacts,
        addOpportunity,
        updateOpportunity,
        deleteOpportunity,
        setOpportunityStatus,
        moveOpportunity,
        runStageAutomations,
        addNote,
        updateNote,
        deleteNote,
        activitiesFor,
        loadActivitiesFor,
        addPipeline,
        addStage,
        renameStage,
        setStageColor,
        updateStage,
        moveStage,
        renamePipeline,
        deletePipeline,
        deleteStage,
        addTask,
        toggleTask,
        updateTask,
        deleteTask,
        addFieldDef,
        saveLeadField,
        removeFieldDef,
        addAppointmentType,
        setAppointmentTypePublic,
        setAppointmentTypeOwner,
        addAppointment,
        updateAppointment,
        deleteAppointment,
        setAvailability,
        addForm,
        updateForm,
        deleteForm,
        submitForm,
        addMember,
        updateMemberRole,
        setMemberCalendarColor,
        saveRole,
        deleteRole,
        setMemberRoleId,
        removeMember,
        addAutomation,
        updateAutomation,
        deleteAutomation,
        addAutomationStep,
        removeAutomationStep,
        markNotificationRead,
        markAllNotificationsRead,
        reloadIntegrations,
        addCampaign,
        updateCampaign,
        deleteCampaign,
        mergeCampaigns,
        setSpend,
        importSpend,
        addLeadSource,
        updateLeadSource,
        deleteLeadSource,
        addMessageTemplate,
        updateMessageTemplate,
        deleteMessageTemplate,
        uploadMedia,
        setMeetingReminders,
        setAfterMeetingChannel,
        dismissDraft,
        setMergeRepeatLeads,
        setCompanySignature,
        setLostReasons,
        addObjectType,
        updateObjectType,
        deleteObjectType,
        addObjectCategory,
        updateObjectCategory,
        deleteObjectCategory,
        saveObjectField,
        deleteObjectField,
        addDocumentTemplate,
        updateDocumentTemplate,
        deleteDocumentTemplate,
        createDocument,
        updateDocument,
        loadDocumentViews,
        addScheduledMessages,
        cancelScheduledMessage,
        setHandlingStatus,
        addLeadStatus,
        renameLeadStatus,
        deleteLeadStatus,
        setLeadStatusColor,
        moveLeadStatus,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
}

export function useStore(): Store {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore must be used within StoreProvider");
  return ctx;
}
