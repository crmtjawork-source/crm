import "server-only";

// The public documentation of /api/v1: a Markdown guide (for people and AI tools) and an OpenAPI spec (for Make,
// Zapier, n8n, Postman, code generators). Keep both in step with the routes under app/api/v1.

export function markdownDocs(base: string): string {
  return `# CRM REST API (v1)

Base URL: \`${base}\`
Format: JSON over HTTPS. Text is UTF-8 (Hebrew is normal). Dates are ISO 8601 (\`2026-12-03T10:00:00Z\`); date-only fields are \`YYYY-MM-DD\`.

## Authentication
Every request carries an API key, created by an admin in the CRM under Settings -> "חיבור כלים (API)":

    Authorization: Bearer crm_xxxxxxxx

(\`X-API-Key: crm_xxxxxxxx\` also works.) Each key has its own permission per data type: **none / read / write**, for leads and for each custom table. A call outside the key's permissions returns 403. Keys cannot delete anything, send messages or change settings. Limit: 300 requests/minute per key (429 when exceeded).

Start with \`GET /me\` — it returns the permissions of the key you are using. Then \`GET /objects\` — it lists the custom tables the key can access, with every field's key, type and allowed values.

## Errors
Non-2xx responses look like \`{ "error": { "code": "invalid_value", "message": "…" } }\`.
400 invalid input (unknown field names are rejected, never ignored) · 401 missing/invalid/expired key · 403 no permission · 404 not found · 409 conflict (duplicate external_ref, or a stage gate blocks a stage change) · 429 rate limit.

## Pulling data
List endpoints return \`{ "data": [...], "next_cursor": "…" | null }\`. Pass \`?limit=\` (1-200, default 50) and \`?cursor=\` to page. Results are ordered by \`updated_at\` ascending, so a sync can remember the last \`updated_at\` it saw and next time ask for \`?updated_since=<that>\`.

### Leads
- \`GET /leads\` — filters: \`updated_since\`, \`phone\` (any format), \`email\`, \`external_ref\`, \`owner_email\`, \`q\` (name contains).
- \`GET /leads/{id}\` — \`{id}\` is the CRM id, or \`ref:<external_ref>\` to use the other system's id.
- \`GET /leads/{id}/notes\` — the lead's notes, newest first.

A lead: \`id, external_ref, name, phone, email, source, tags[], fields{} (custom lead fields, name -> text), owner_email, status, campaign_id, deal{pipeline, stage, status, value} | null, created_at, updated_at, last_activity_at\`.

### Custom tables (clients, properties, …)
- \`GET /objects\` — the tables and fields.
- \`GET /objects/{table}/records\` — \`{table}\` is the table's id or its name. Filters: \`updated_since\`, \`external_ref\`, \`owner_email\`, \`lead_id\`, \`q\` (title contains).
- \`GET /objects/{table}/records/{id}\` — \`{id}\` is the CRM id or \`ref:<external_ref>\`.

A record: \`id, type_id, external_ref, title, data{<field key>: value}, owner_email, lead_id, created_at, updated_at\`. Field keys (like \`f_a1b2c3\`) come from \`GET /objects\`; use them, not the labels.

## Writing data (needs "write" permission)
- \`POST /leads\` — body: \`name, phone, email, tags[], fields{}, owner_email, external_ref, source\` (at least name, phone or email). Matches an existing lead by \`external_ref\`, then phone, then email: if found it is updated (200), otherwise created (201). The response includes \`created: true|false\`. A new lead starts the business's "new lead" automations, unless you send \`run_automations: false\` (for a lead added by hand rather than an incoming one).
- \`PATCH /leads/{id}\` — any of: \`name, phone, email, tags\` (replaces the list), \`add_tags\`, \`fields\` (merged; a \`null\` value removes that field), \`owner_email\` (must be a team member; \`null\` unassigns), \`external_ref, source\`.
- \`POST /leads/{id}/notes\` — \`{ "text": "…" }\` adds a note to the lead's timeline (marked with the key's name).
- \`GET /tasks\` — open tasks (\`done=true\` for finished ones). Filters: \`lead_id\`, \`assignee\` (team member's name or email), \`due_until\` (YYYY-MM-DD, inclusive, so overdue tasks are included). Needs "leads" read.
- \`POST /tasks\` — \`{ "title", "lead_id"?, "assignee"? (name or email of a team member), "due_date"? (YYYY-MM-DD), "due_time"? (HH:MM, needs due_date) }\`.
- \`PATCH /tasks/{id}\` — any of \`title, assignee, due_date, due_time, done\` (\`null\` clears assignee / due date / time). Tasks follow the key's "leads" permission.
- \`POST /objects/{table}/records\` — \`{ "data": {<field key>: value}, "owner_email"?, "lead_id"?, "external_ref"? }\`. Required fields must be present. An existing \`external_ref\` updates that record instead.
- \`PATCH /objects/{table}/records/{id}\` — \`{ "data": {changed fields only; null clears a field}, "owner_email"?, "lead_id"?, "external_ref"? }\`.

Field value rules (checked on write): text/phone/email/url -> string · number/currency -> number · date -> "YYYY-MM-DD" · datetime -> ISO string · checkbox -> true/false · select -> one of the option values · multi_select -> array of option values · relation -> id of a record · contact -> id of a lead · user -> a team member's email. \`null\` clears.

Changing a record's stage field is checked against the business's stage requirements; if something is missing the call fails with 409 \`stage_gate\` and names what is missing.

## Typical flows
**Mirror leads from another system:** POST /leads with \`external_ref\` = the other system's id on every change. Safe to repeat: the same ref never creates a duplicate.
**Pull what changed:** loop \`GET /leads?updated_since=<last seen>&limit=200\`, following \`next_cursor\`, then store the newest \`updated_at\`. Same for \`/objects/{table}/records\`.
**Write a value back:** \`PATCH /leads/ref:123 {"fields":{"סטטוס חיצוני":"שולם"}}\`.

## For AI assistants
1. Call \`GET /me\`, then \`GET /objects\` to learn what you may access and each field's key and allowed values.
2. Use field keys from \`/objects\` exactly; never guess keys or option values.
3. Before writing, read the record you will change. Send only the fields you intend to change.
4. Prefer \`external_ref\` when the data comes from another system, so repeated runs update instead of duplicating.
5. Do not retry a 4xx error unchanged: read the message and fix the request.
`;
}

const errorSchema = { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } };
const idParam = { name: "id", in: "path", required: true, description: "CRM id, or ref:<external_ref>", schema: { type: "string" } };
const tableParam = { name: "table", in: "path", required: true, description: "Table id or name (see GET /objects)", schema: { type: "string" } };
const listParams = [
  { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 200, default: 50 } },
  { name: "cursor", in: "query", schema: { type: "string" } },
  { name: "updated_since", in: "query", description: "ISO timestamp", schema: { type: "string", format: "date-time" } },
  { name: "external_ref", in: "query", schema: { type: "string" } },
  { name: "owner_email", in: "query", schema: { type: "string" } },
];
const ok = (ref: string, desc = "OK") => ({ description: desc, content: { "application/json": { schema: { $ref: `#/components/schemas/${ref}` } } } });
const list = (ref: string) => ({ description: "OK", content: { "application/json": { schema: { type: "object", properties: { data: { type: "array", items: { $ref: `#/components/schemas/${ref}` } }, next_cursor: { type: ["string", "null"] } } } } } });
const body = (schema: object) => ({ required: true, content: { "application/json": { schema } } });
const errors = { "400": { description: "Invalid input" }, "401": { description: "Missing or invalid key" }, "403": { description: "No permission" }, "404": { description: "Not found" }, "409": { description: "Conflict" } };

export function openApiSpec(base: string) {
  const leadInput = {
    type: "object",
    additionalProperties: false,
    properties: {
      name: { type: "string" },
      phone: { type: ["string", "null"] },
      email: { type: ["string", "null"] },
      tags: { type: "array", items: { type: "string" }, description: "Replaces the lead's tags" },
      add_tags: { type: "array", items: { type: "string" } },
      fields: { type: "object", additionalProperties: { type: ["string", "number", "boolean", "null"] }, description: "Custom lead fields; null removes one" },
      owner_email: { type: ["string", "null"] },
      external_ref: { type: ["string", "null"] },
      source: { type: "string" },
      run_automations: { type: "boolean", description: "POST only. false skips the \"new lead\" automations (a lead added by hand, not an incoming one)" },
    },
  };
  const recordInput = {
    type: "object",
    additionalProperties: false,
    properties: {
      data: { type: "object", description: "Field key -> value (keys from GET /objects); null clears a field" },
      owner_email: { type: ["string", "null"] },
      lead_id: { type: ["string", "null"] },
      external_ref: { type: ["string", "null"] },
    },
  };
  return {
    openapi: "3.1.0",
    info: { title: "CRM API", version: "1.0.0", description: "Read and edit CRM data with an API key. Full guide: " + base + "/docs" },
    servers: [{ url: base }],
    security: [{ bearer: [] }],
    components: {
      securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "API key (crm_…) created in Settings -> API" } },
      schemas: {
        Error: errorSchema,
        Lead: {
          type: "object",
          properties: {
            id: { type: "string" },
            external_ref: { type: ["string", "null"] },
            name: { type: "string" },
            phone: { type: ["string", "null"] },
            email: { type: ["string", "null"] },
            source: { type: ["string", "null"] },
            tags: { type: "array", items: { type: "string" } },
            fields: { type: "object" },
            owner_email: { type: ["string", "null"] },
            status: { type: ["string", "null"] },
            campaign_id: { type: ["string", "null"] },
            deal: { type: ["object", "null"], properties: { id: { type: "string" }, pipeline: { type: "string" }, stage: { type: "string" }, status: { type: "string" }, value: { type: ["number", "null"] } } },
            created_at: { type: "string" },
            updated_at: { type: "string" },
            last_activity_at: { type: ["string", "null"] },
          },
        },
        Task: { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, lead_id: { type: ["string", "null"] }, lead_name: { type: ["string", "null"] }, assignee: { type: ["string", "null"] }, due_date: { type: ["string", "null"] }, due_time: { type: ["string", "null"] }, done: { type: "boolean" }, created_at: { type: "string" } } },
        Note: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, created_at: { type: "string" } } },
        Record: {
          type: "object",
          properties: {
            id: { type: "string" },
            type_id: { type: "string" },
            external_ref: { type: ["string", "null"] },
            title: { type: "string" },
            data: { type: "object" },
            owner_email: { type: ["string", "null"] },
            lead_id: { type: ["string", "null"] },
            created_at: { type: "string" },
            updated_at: { type: "string" },
          },
        },
        Table: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, singular: { type: "string" }, access: { type: "string", enum: ["read", "write"] }, fields: { type: "array", items: { type: "object" } } } },
      },
    },
    paths: {
      "/me": { get: { operationId: "whoAmI", summary: "The key's name and permissions", responses: { "200": { description: "OK" }, ...errors } } },
      "/leads": {
        get: {
          operationId: "listLeads",
          summary: "List leads (ordered by updated_at ascending)",
          parameters: [...listParams, { name: "phone", in: "query", schema: { type: "string" } }, { name: "email", in: "query", schema: { type: "string" } }, { name: "q", in: "query", description: "Name contains", schema: { type: "string" } }],
          responses: { "200": list("Lead"), ...errors },
        },
        post: { operationId: "upsertLead", summary: "Create a lead, or update the one matching external_ref / phone / email", requestBody: body(leadInput), responses: { "200": ok("Lead", "Updated an existing lead (created: false)"), "201": ok("Lead", "Created"), ...errors } },
      },
      "/leads/{id}": {
        get: { operationId: "getLead", summary: "One lead", parameters: [idParam], responses: { "200": ok("Lead"), ...errors } },
        patch: { operationId: "updateLead", summary: "Change a lead", parameters: [idParam], requestBody: body(leadInput), responses: { "200": ok("Lead"), ...errors } },
      },
      "/leads/{id}/notes": {
        get: { operationId: "listLeadNotes", summary: "A lead's notes, newest first", parameters: [idParam, listParams[0], listParams[1]], responses: { "200": list("Note"), ...errors } },
        post: { operationId: "addLeadNote", summary: "Add a note to a lead", parameters: [idParam], requestBody: body({ type: "object", required: ["text"], properties: { text: { type: "string", maxLength: 5000 } } }), responses: { "201": ok("Note", "Created"), ...errors } },
      },
      "/tasks": {
        get: { operationId: "listTasks", summary: "Open tasks (done=true for finished), soonest due first", parameters: [...listParams, { name: "lead_id", in: "query", schema: { type: "string" } }, { name: "assignee", in: "query", description: "Team member name or email", schema: { type: "string" } }, { name: "done", in: "query", schema: { type: "boolean" } }, { name: "due_until", in: "query", description: "YYYY-MM-DD, inclusive", schema: { type: "string" } }], responses: { "200": list("Task"), ...errors } },
        post: { operationId: "createTask", summary: "Create a task", requestBody: body({ type: "object", required: ["title"], properties: { title: { type: "string" }, lead_id: { type: "string" }, assignee: { type: "string" }, due_date: { type: "string" }, due_time: { type: "string" } } }), responses: { "201": ok("Task", "Created"), ...errors } },
      },
      "/tasks/{id}": {
        get: { operationId: "getTask", summary: "One task", parameters: [idParam], responses: { "200": ok("Task"), ...errors } },
        patch: { operationId: "updateTask", summary: "Change a task (done, due date, assignee, title)", parameters: [idParam], requestBody: body({ type: "object", properties: { title: { type: "string" }, assignee: { type: ["string", "null"] }, due_date: { type: ["string", "null"] }, due_time: { type: ["string", "null"] }, done: { type: "boolean" } } }), responses: { "200": ok("Task"), ...errors } },
      },
      "/objects": { get: { operationId: "listTables", summary: "Custom tables this key can access, with their fields", responses: { "200": { description: "OK", content: { "application/json": { schema: { type: "object", properties: { data: { type: "array", items: { $ref: "#/components/schemas/Table" } } } } } } }, ...errors } } },
      "/objects/{table}/records": {
        get: { operationId: "listRecords", summary: "Records of a table", parameters: [tableParam, ...listParams, { name: "lead_id", in: "query", schema: { type: "string" } }, { name: "q", in: "query", description: "Title contains", schema: { type: "string" } }], responses: { "200": list("Record"), ...errors } },
        post: { operationId: "upsertRecord", summary: "Create a record (an existing external_ref updates it instead)", parameters: [tableParam], requestBody: body(recordInput), responses: { "200": ok("Record", "Updated (created: false)"), "201": ok("Record", "Created"), ...errors } },
      },
      "/objects/{table}/records/{id}": {
        get: { operationId: "getRecord", summary: "One record", parameters: [tableParam, idParam], responses: { "200": ok("Record"), ...errors } },
        patch: { operationId: "updateRecord", summary: "Change a record (only the fields sent)", parameters: [tableParam, idParam], requestBody: body(recordInput), responses: { "200": ok("Record"), ...errors } },
      },
    },
  };
}
