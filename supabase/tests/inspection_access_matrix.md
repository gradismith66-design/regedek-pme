# Inspection access security test matrix

Run these checks only against an isolated local or staging project with synthetic users, PMEs, appointments, reports, and files. Never use production identities or documents as test fixtures.

## Fixture roles and relationships

Create:

- one active supervisor;
- one active administrator with the existing privileged-admin status;
- two active agents;
- two readers;
- one active privileged Super Admin for each existing protected account;
- one custom user;
- one staff profile with role `disabled`;
- PME A assigned to Agent A through an inspection appointment;
- a second appointment and report for PME A assigned to Agent B;
- PME B assigned to Agent B through a different appointment;
- PME C assigned to Reader A through `private.reader_pme_assignments`;
- an unassigned PME D;
- reports, physical inspection documents, active and inactive attachments, and Storage objects for each PME.

## RLS and direct API matrix

| Principal | Resource / operation | Expected |
|---|---|---|
| Supervisor | SELECT any PME, including archived PME | Allow |
| Supervisor | SELECT any appointment, report, attachment, physical document, and inspection history | Allow |
| Supervisor | Read global staff activity history without an extra grant | Allow |
| Supervisor | SELECT inspection Storage object attached to any PME | Allow |
| Supervisor | INSERT report without `inspection.create` | Deny |
| Supervisor | INSERT appointment or attachment without `inspection.schedule` | Deny |
| Supervisor | UPDATE inspection or physical document without its update permission | Deny |
| Supervisor | DELETE Storage object without `inspection.schedule` | Deny |
| Active privileged Super Admin | `private.is_super_admin()` and privileged management RPCs | Allow |
| Banned privileged Super Admin with a still-valid JWT | `private.is_super_admin()`, `my_permissions()`, read/write/RPC/Storage | Deny |
| Second protected Super Admin | Retain admin role after the forward migration; privileged RPCs while active | Allow |
| Privileged admin | SELECT globally with the effective read permission | Allow |
| Privileged admin | Each write without its corresponding permission | Deny |
| Privileged admin | List and change Reader–PME assignments through the management RPCs | Allow |
| Privileged admin | Read the Reader–PME assignment audit RPC | Allow |
| Other authenticated user | List or change Reader–PME assignments through the management RPCs | Deny |
| Other authenticated user | Read the Reader–PME assignment audit RPC | Deny |
| Agent A | SELECT own report and appointment assigned to Agent A | Allow |
| Agent A | SELECT Agent B's report for PME A, which also has an appointment assigned to Agent A | Deny |
| Agent A | INSERT report for PME A without the exact appointment assigned to Agent A | Deny |
| Agent A | SELECT report linked to the exact appointment assigned to Agent A | Allow |
| Agent A | SELECT physical inspection document linked to Agent A's appointment | Allow |
| Agent A | SELECT legacy unlinked physical inspection document | Deny |
| Agent A | SELECT PME A and related authorized documents | Allow |
| Agent A | SELECT report, appointment, or file for Agent B / PME B without assignment | Deny |
| Agent A | SELECT PME D or its associated records | Deny |
| Reader A | SELECT PME C and its associated inspections, reports, documents, attachments, and histories | Allow |
| Reader A | SELECT PME A, B, or D without an assignment | Deny |
| Reader A | INSERT, UPDATE, DELETE, or invoke a write RPC | Deny |
| Reader A | Change role reader → agent → reader; query old PME C without a new assignment | Deny |
| Custom | SELECT only explicitly assigned PME rows and related resources | Allow only within the assignment |
| Disabled profile | SELECT any protected row or Storage object | Deny |
| Disabled profile | Invoke any write or offline-sync RPC | Deny |
| Anonymous | Read or mutate any private PME or inspection resource | Deny |

## Agent inspecteur matrix

The forward migrations assign only the explicitly configured inspector accounts to `inspecteur`. The role's effective permissions include `pme.read`, `document.read`, `inspection.read`, `inspection.create`, `inspection.attachments.manage`, `inspection.schedule.read`, `inspection.schedule.validate`, `inspection.schedule.reject`, and `inspection.schedule.reschedule`. It must not inherit `inspection.update`, `purchase.read`, financial write permissions, PME write permissions, settings, or staff-management permissions. The separate self-scheduling policy allows only creating an appointment for the signed-in inspector on an active PME awaiting inspection. Appointment visibility does not grant access to unassigned reports, inspection attachments, or payment tables.

| Principal | Resource / operation | Expected |
|---|---|---|
| Agent inspecteur | `my_permissions()` | Return exactly the inspector permissions above; no `purchase.*` or payment permission |
| Agent inspecteur | SELECT active `public.pmes` directly through PostgREST | Allow, read-only |
| Agent inspecteur | SELECT archived PME rows | Deny |
| Agent inspecteur | Call `inspector_assigned_pmes()` | Return only assigned PME identity/contact/location fields |
| Agent inspecteur | Call `inspector_dashboard_stats()` | Return aggregate counts only; deny other roles |
| Agent inspecteur | SELECT all rows from `pme_inspection_appointments` through the schedule-read policy | Allow, read-only |
| Agent inspecteur | SELECT all appointment-history rows through the schedule-read policy | Allow, read-only |
| Agent inspecteur | SELECT another inspector's report, attachment, or linked physical document | Deny |
| Agent inspecteur | SELECT any `bag_orders`, `bag_payments`, purchases, or cash/bank data | Deny |
| Agent inspecteur | Read an inspection-linked payment record | No linked payment relation currently exists; must remain unavailable until a scoped schema/RLS design is approved |
| Agent inspecteur | INSERT report for own assigned appointment while PME is pending inspection | Allow |
| Agent inspecteur | INSERT report for another inspector's or unassigned appointment | Deny |
| Agent inspecteur | INSERT an appointment for self on an active PME awaiting inspection | Allow |
| Agent inspecteur | INSERT an appointment for another inspector or a PME outside the pending-inspection status | Deny |
| Agent inspecteur | Direct UPDATE of any appointment or change its assignment | Deny |
| Agent inspecteur | Validate any open appointment with `inspection.schedule.validate` and a reason | Allow through `transition_inspection_appointment`; append history |
| Agent inspecteur | Reject any open appointment with `inspection.schedule.reject` and a reason | Allow through `transition_inspection_appointment`; append actor/time/history |
| Agent inspecteur | Reschedule any open appointment with `inspection.schedule.reschedule`, future date, and reason | Allow through `transition_inspection_appointment`; preserve before/after date and history |
| Agent inspecteur | Upload an attachment to own assigned appointment/report | Allow |
| Agent inspecteur | Deactivate an attachment or delete its Storage object | Deny |
| Agent inspecteur | Read dossier/authorization histories and PME documents for active PME rows | Allow, read-only |
| Agent inspecteur | Read moratoria, moratorium files, purchases, payments, server settings, or another staff profile | Deny |
| Agent inspecteur | Read own account details in the personal settings screen | Allow |
| Agent inspecteur | Insert, update, or delete PME rows; change authorization or dossier fields | Deny |
| Agent inspecteur | Open a PME detail view in browser/mobile | Allow read-only; no PME edit controls |
| Agent inspecteur | Open other browser/mobile administrative routes directly | No data or administrative operation; redirect/block |
| Agent / supervisor / admin not assigned | Existing application access after migration | Preserve all prior effective permissions |
| Agent inspecteur | Report own open assigned appointment | Insert report and atomically move appointment to `EFFECTUEE`; append history |
| Agent inspecteur | Report canceled/completed or another inspector's appointment | Deny |
| Agent inspecteur | Reschedule own open appointment with a future date and required reason | Move to `REPORTEE`; retain before/after date, reason, actor, and timestamp |
| Agent inspecteur | Cancel own open appointment without a reason | Deny |
| Agent inspecteur | Cancel own open appointment with a reason | Move to `ANNULEE`; retain appointment and append history |
| Agent inspecteur | Load a postponed appointment on/after its new scheduled time | Return it to `PLANIFIEE`; append history while retaining the previous postponement in the before snapshot |

For every denial, repeat the request directly against PostgREST, RPC, and Storage endpoints with the authenticated test JWT; do not rely on the React interface.

## Storage matrix

| Scenario | Expected |
|---|---|
| Unauthenticated GET, download, upload, update, or delete | Deny |
| Authorized reader/supervisor GET of a linked object in scope | Allow |
| Read by changing object name, PME ID, report ID, or appointment ID | Deny |
| Upload under `offline/<actor>/<operation>/<uuid>` for an owned, authorized report | Allow with `inspection.schedule` or the inspector-only attachment permission |
| Upload using another actor's path or an unassigned parent | Deny |
| Upload with no matching report/appointment or mismatched PME | Deny |
| Register attachment before upload | Deny |
| Register with falsified MIME or file size metadata | Deny |
| Replace an existing object using upsert | Deny unless a separately reviewed update policy is introduced |
| Delete an object outside the caller's scope | Deny |
| Delete an object referenced by an active attachment row, even in caller's scope | Deny |
| Delete an object after its attachment has been explicitly deactivated and access is still authorized | Allow |
| Request a signed URL after access is revoked | Deny; verify that any previously issued URL expires within its configured lifetime |
| File body whose actual content disagrees with declared MIME | Must be separately checked by a content-scanning control; Storage MIME metadata alone is not proof |

## Revocation, synchronization, and local data

1. Remove Reader A's assignment to PME C; a new query and a new signed-URL request must be denied.
2. Reassign an appointment from Agent A to Agent B; subsequent Agent A reads and writes must be denied, while Agent B's authorized reads succeed.
3. Revoke `inspection.create`, `inspection.schedule`, or `inspection.attachments.manage`; direct RPC calls and queued synchronization must be denied without changing report or attachment records.
4. Change an account to `disabled` or ban it; verify server-side SELECT, Storage, RPC, and sync denial using the still-valid test JWT where possible.
5. Simulate lost network response after server commit; retry the same operation ID and confirm exactly one report exists.
6. Retry an operation ID with changed PME, result, observations, date, or inspector; expect conflict and no mutation.
7. Test a stale local permission snapshot: it must not authorize private offline reads or server synchronization.
8. Test storage quota and account switching; one user's drafts and files must not be readable by the other user.
9. In the terrain UI, go offline after reading a PME; verify that PME details, inspections, and private documents disappear, while local drafts remain clearly marked as unsynchronized.
10. Revoke a PME assignment before sync; verify the UI reports an authorization conflict and does not upload the associated file.
11. Revoke `inspection.schedule` after Storage upload but before attachment metadata registration; verify the metadata RPC denies the registration, the local operation records a possible orphan, and no Storage deletion is attempted.
12. Revoke an appointment from Agent A; verify new report, attachment, physical-document, RPC, and Storage reads fail even if the client still holds an old JWT.
13. Change a Reader to Agent; verify all Reader–PME assignment rows are removed and audited. Change the same user back to Reader; verify access is denied until each assignment is explicitly created again.
14. Sign out with pending operations and photos; verify the UI warns, private PME/document snapshots are purged, pending work is quarantined rather than deleted, and the same user must authenticate and revalidate before a retry.
15. Drop network while the private report form is open; verify the form closes and attempts a local draft save. If local persistence fails, confirm the error is surfaced and nothing is presented as server-authorized.

## Execution gate

This matrix is a prepared test specification, not evidence that the migrations have been applied or that any scenario has passed. Run it only after migration-history reconciliation and after applying the forward migrations in an isolated staging project. The inspector migration is prepared locally and has not been applied to Supabase. The service worker must remain limited to the public shell and versioned static assets; IndexedDB contents are not encrypted by the application.

## Local test coverage versus server validation

The Vitest suites cover local IndexedDB behavior, quarantine, retry/idempotency flow, client-side permission revalidation, and orphan-candidate tracking with mocks. They do not prove RLS, RPC ownership, Storage policies, account ban enforcement, or concurrent assignment revocation. Every row above that mentions direct SQL, PostgREST, RPC, signed URLs, or Storage requires an isolated Supabase project with synthetic accounts and fixtures. Keep the two existing privileged-admin identities unchanged; test the banned-account scenario using a synthetic isolated copy, never by banning a production identity.

For a possible orphan, use a read-only reconciliation query/report first: compare the recorded Storage path against `pme_inspection_attachments.storage_path`, its report/PME ownership, and `storage.objects`. Do not remove any object merely because the client has a local `uploaded_unregistered` marker. Cleanup requires separate review and explicit authorization after confirming that no active attachment references the object.
