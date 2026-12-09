# Evidence: «Algo falló: unknown_machine: mch_…» (task on another organization's machine)

Base: `origin/dev` @ 43c17ec24. Branch `fix/task-machine-on-demand`. Evidence only, no fix. Failing tests committed:

- `apps/desktop/tests/unit/web-task-other-org-machine.test.ts` (77376df70): 3 orgs, active `p` = `default_context`.
  - ok: boot reads only `p` (gate precondition).
  - FAIL: send with the task's own context `x` and machine `m_x` → `{ what: shell.service.failed, detail: "unknown_machine" }`, nothing reaches `m_x`.
  - FAIL: switch the view to `x`, then send before `refresh()` has read `x` → `unknown_machine`.
- `apps/mobile/scripts/task-machine-other-org.test.ts` (62f1195e8):
  - FAIL: context B active (`contextFor(set, "org_b")`). Listing for B. Task host `mch_staff` (org A) → `taskScreenReachability` = `missing_host`.
  - FAIL: the screen holds the `Host` of `mch_staff` listed under A. The list is reread with B's context and drops it. Send → `HostError("unknown_machine", "mch_staff")`, shown as **`Algo falló: unknown_machine: mch_staff`**. This is the exact production text.

Run them with `node --test <file>` from `apps/desktop` or `apps/mobile`. Both files exit in under 1 s.

## 1. Code path from composer send to `unknown_machine`

### Danil Móvil (`apps/mobile`): the reported red text

1. Composer → `send` in `src/app/task/[host]/[workspace]/[folder]/[id].tsx:505` → `sendToTask(host, …)`. `host` comes from `hostOf(params.host)` at `:107`, which is `hosts.find(id)` (`src/lib/machines.tsx:364`).
2. `sendToTask` → `host.call("send_message", workspace, …)` (`src/lib/engine.ts:607`).
3. `Host.call` (`src/lib/hosts.ts`). `send_message` is an intent, so it is not a read → `fleet.raw(envelope)` at `:286`. The envelope has no `context`.
4. `Fleet.raw` → `Fleet.send` (`packages/features/machines/src/model/fleet/fleet.ts:623`) → `this.member(machine)` is undefined → **`throw new FleetError("unknown_machine", machine)` at `fleet.ts:626`**. Later checks that can throw the same error:
   - `fleet.ts:672`: the member was replaced while the call was in flight.
   - `fleet.ts:487` (`wake`): the mobile `connect` wrapper calls `fleet.wake` for every intent (`hosts.ts:205`).
   - `fleet.ts:499` (`untilOnline`).
   - `fleet.ts:593/599` (`readNow`): reads.
5. `hostError()` (`hosts.ts:167`) → `new HostError(error.code, error.detail ?? label)`. The label is the machine id when nothing else is known. So the message is `"unknown_machine: mch_…"`.
6. `fail()` in the task screen. None of its special cases match, so `t("task.error", { detail: error.message })` at `[id].tsx:251` renders `Algo falló: unknown_machine: mch_…`. `src/lib/taskQueue.ts` (`message()`) and `src/app/(home)/*.tsx` use the same `task.error` template.

How the `Host` and the fleet member get out of sync:

- `accountFleet.set()` (`hosts.ts:317–330`) calls `fleet.setMachines(list)` and removes the member of any machine that is not in the new list. A `Host` already handed out keeps pointing at the id: the screen's closure, a pending `sendWithHandover`, and the module-level `taskQueue` map (`taskQueue.ts:106`).
- The list is reread from several triggers: AppState `active` (`machines.tsx:230`), `reloadComputers`, and a plane change. Every reread uses the context of that moment (`edge.ts:343` `X-Danil-Session` = `contextRef`).
- After the web posts `identity/organizations/select`, `default_context` and `active_organization_id` point at another org. The next mobile read lists that org's machines, and the staff VM drops out.
- Steady state: no `Host` at all → `missing_host` (`src/lib/authGuard.ts:36–48`). A task the person can use is presented as missing.
- Another case, not covered by a test because it waits for the intent deadline: the list drops the machine while `wake` is in flight. `startMember` waits on a closed link until `deadlines.intent`, then returns `machine_timeout/start` (mobile `start_timeout`). It does not fail fast.

### Danil Web

1. Composer → `send.ts` (packages/features/chat) → IPC `send_message` with `x-danil-context` and `x-terminus-machine` → `createContextRouter.handle` (`packages/features/machines/src/queries/context-router.ts:112`) → `core(context)`.
2. `core(context)` builds the router with `scopedFleet(fleet, { context, org })` (`context-router.ts:76`).
3. `router.handle` (`router.ts:890`). On the web `local` is false, so it reaches `if (machine && machine !== self && fleet.has(machine))`. `scopedFleet.has` → `allowed(machine)` (`scoped-fleet.ts:17`, the scoped `machines()`) is false because the fleet has no member (`m_x`, `x`) → **`throw new FleetError("unknown_machine", machine)` at `router.ts:955`**.
4. `named()` (`router.ts:317–319`) logs `[máquinas] bug: unknown_machine` and returns `{ what: { clave: "shell.service.failed" }, detail: "unknown_machine" }` (`router.ts:989`).
5. `setError(prosaDe(error))` (`send.ts:353` and others) → error toast (`packages/shell/src/app/principal.tsx:161`) with «Danil no pudo completar la operación.». The web does not show the raw code, but the toast is generic and offers no action.

Other web throw sites:

- `scoped-fleet.ts:43`: an envelope call for a machine outside the scope.
- `router.ts:913`.
- `context-router.ts:65` and `:105`: an unknown context, or the selection was cleared.
- `context-relay-pool.ts:71/120/151/162/188`: these throw `{ code: "unknown_machine" }` when the pool link is closed. That is a different cause from the one above.

Even after the member exists, an inactive org's link is refused:

- `context-relay-pool.ts:152`: `{ code: "machine_off" }` when `!allowed(context)`.
- `ticket-claims.ts:61`: admission returns `unavailable`.
- `ticket-claims.ts:75`: wake returns `inactive_organization`.

So making `m_x` a member is not enough while `x` is not the active org.

## 2. What each surface knows about which machines and orgs exist

| State | Web | Mobile |
|---|---|---|
| Session set and contexts | `danil_session_status` → `groups()` (`window-context.ts`); `scope.info(ctx)` | `edge.sessions()` → `sessionSetOf` (`edge-sessions.ts`); read once per person/activeOrg (`edge-account.tsx:91–105`) |
| Active org | `confirmedActiveContext()` (`window.tsx:202`) = router `activeContext()` ?? `scope.current()` ?? `base.active.current()`, checked against `scope.info`. The server-side `default_context` is set by `organizations/select` (`window-session.tsx:297–301`) | `contextFor(set, activeOrg)` (`edge-sessions.ts:40`, used at `edge-account.tsx:98`). `activeOrg` = `active_organization_id` from `identity/organizations`. Choosing an org reloads the page (`edge-account.tsx:68`) |
| Machine inventory | `scope.inventory()` reads only the viewed context (`window-context.ts:132`) and keeps contexts already read in this load. Rows are filtered to `organization_id === group.org` (`:145`). `rowsByContext` → `fleet.setMachines` (`window.tsx:210`); an active group is applied early (`:247`) | `plane.computers()` with the single `contextRef` (`machines.tsx:160`). The list replaces the whole fleet (`machines.tsx:272` → `hosts.ts:317`) |
| Fleet members | Keyed by (machine, context) (`member-key.ts`). Pruned by `pruneContexts` | Keyed by machine only (no context). The whole fleet is recreated when `plane` (context) changes (`machines.tsx:238–262`) |
| Ticket claims | `createTicketClaims(onlyActive)` (`window.tsx:67`): only the active context admits or wakes | One `admit` and `wake` bound to `contextRef` (`controlPlane.ts` `edgeMachinesPlane`). No per-machine context |
| Relay pool | `createContextRelayPool(…, onlyActive)`. `pool.sync()` runs on `onActive` (`window.tsx:143`) | None. One `RelaySession` per machine, admitted with the current context |
| Task → machine | `unwrap(id, fleet.remotes(activeContext))` (`window.tsx:306`, `taskWritable :296`); headers `x-terminus-machine` and `x-danil-context` | URL `/m/task/<host>/…` → `hostOf(host)` |

## 3. Every place that decides membership (is this machine usable here?)

- `Fleet.setMachines` (`fleet.ts:88`) and `Fleet.member` (`fleet.ts:62`). `Fleet.close` clears everything (`fleet.ts:559`).
- `scopedFleet.machines()` and `allowed()` (`scoped-fleet.ts:17–20`): same context, `kind === "organization"` and `organizationId === org`.
- `windowContext.inventory`: `viewed` (`:132`) and the org filter (`:145`).
- `Fleet.pruneContexts` (via `inventory`).
- `createContextRelayPool` `allowed` (`:21`, `:152`) and `createTicketClaims` `allowed` (`:61`, `:75`).
- `context-router` `core()` / `contextInfo` (`:63–65`) and `sourceMachine` (`:56`).
- `router.handle` checks `fleet.has(machine)` (`router.ts:911–913`, `:953–955`).
- Web `taskWritable` and `taskMachine` (`window.tsx:296–306`) use the active context's remotes.
- Mobile:
  - `contextFor` (`edge-sessions.ts:40`).
  - `placeWorkspaces` (`edge-workspaces.ts`): which workspaces each machine gets.
  - `accountFleet.set` (`hosts.ts:317–330`).
  - `beforeReconnect` refuses a machine that is not in `plane.computers()` (`machines.tsx:251–255`).
  - `hostOf` (`machines.tsx:364`).
  - `taskScreenReachability` (`authGuard.ts:36`).

## 4. Underlying design flaw

The task → machine resolution depends on the inventory of the active context, not on the task's own identity. A task already names its machine, its workspace and, through the workspace, its org. Yet every layer answers "does this machine exist?" by checking the active org's inventory:

- the web's scoped fleet, pool and claims;
- the phone's single-context fleet and `hostOf`.

ADR 2026-12-06 ("one active org, one context") was implemented as a membership rule ("only the active org's machines exist"). It should have been a boot and request rule ("only the active org is read eagerly"). Three consequences:

1. A concrete task on a machine of another org the person belongs to has no member. It shows `missing_host`, or `unknown_machine` when a `Host` or task context is still held.
2. A reread with another context removes the member under a live screen. There is no notion of "pinned by an open task".
3. Errors are raw codes. The web turns the fleet's "this is a bug" path into a generic toast. The phone prints the code. Neither offers an action.

## 5. Errors our path produces (inputs for Neon's `machineFailureView` in `packages/ui/src/lib/machine-status.ts`)

Agreed signature: `machineFailureView(error, { machineName, wakes }) → { kind, tone, message, action? }`.

- `unknown_machine`: the fleet has no member.
  - Sources: `FleetError`, plus `HostError` on mobile.
  - Throw sites: `fleet.ts:472/487/499/593/599/626/672`, `scoped-fleet.ts:43`, `router.ts:913/955`, `context-router.ts:65/105`.
  - The plain `{ code }` from the relay pool (`context-relay-pool.ts:71/120/151/162/188`) means the link was closed.
  - Web: it reaches the UI as `{ what: shell.service.failed, detail: "unknown_machine" }`.
  - Proposed kind: `org_mismatch` when the machine belongs to another org of the person; otherwise retry.
- `inactive_organization`: from `ticket-claims.ts:75` (wake of an inactive org). → `org_mismatch` / `switch_org`.
- `machine_off`:
  - `context-relay-pool.ts:152` (inactive context, with `detail` = machine id). This is the same `org_mismatch` cause disguised as off.
  - `fleet.send` (off, `canWake` true/false).
  - `fromRelay` for `machine_stopped` (canWake) and `machine_unreachable` (`detail: "machine_unreachable"`).
  - Mobile maps it to `start_failed` (canWake) or `machine_asleep`.
- `machine_lost`: socket down (`detail: "link_down"`) and retried once, or the link closed during start (`fleet.ts` `startMember` onClose, `detail: "start"`). → `reconnect`.
- `machine_timeout`: `detail: "start"`, mobile `start_timeout`. → `retry`/`wake`.
- Known 409 ticket refusals (`knownTicketRefusal`, `classifyTicketAdmissionFailure`):
  - `machine_stopped` → `wake`;
  - `machine_unreachable`, including details `machine_not_found`, `no_account`, `invalid_admission_url`, `forbidden` and other 403/409 codes → `reconnect`;
  - `license_required` → `billing`;
  - transient: `machines_unavailable`, `rate_limited`, `unauthorized`, `csrf_failed`.
- `version_mismatch` (mobile `machine_outdated`).

## 6. Not done (per scope change)

- No on-demand resolution.
- No error mapping. `packages/features/machines/src/model/machine-failure.ts` was not created; the mapping belongs to Neon's `machine-status.ts`.
- No UI change.

Requests gate, `tsc -b`, lint and the full suites were not run in this step.
