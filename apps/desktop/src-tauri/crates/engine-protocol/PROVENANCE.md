# Contract provenance

RPC1 and `commands.json` were derived from the Terminus engine source
(`danil-labs/harness-app`, commit `96dba061f0db4af915f6d035c8413fbd0fb430fb`,
Apache-2.0); the manifest was regenerated on
`b40d34999d140d30a0e1192ba752b2fdb860dc90`. The generator reads the engine
source and is not part of this repository.

`commands.json`: 543 entries: 362 invocations, 146 CLI routes, 12 RPC routes,
three channels and twenty window/bridge functions; 36 events. Names, camelCase parameters, reference Rust
types and literal events are kept.

On 2026-10-19 the contract renamed its two concepts (317 commands, 27 events):
the CLI that runs a turn goes from `agent` to `provider` and the user agent from
`encargado` to `agent`, in command names, parameters, fields and events.
`list_agents` became `list_providers`. The code-hosting family that held that
name is now `git_host`: `list_git_hosts`, `connect_git_host`, `git_host_projects`
and the rest, the `gitHost` parameter, the `git_host` field of sources and
repositories, and `GitHostInfo`. Files on disk keep their keys; the types that
are stored and also travel cross the contract wrapped in `Wire`, which renames
their keys. There are no aliases. This copy is byte-identical to the engine's.
SHA-256:
`c709fce517516b3530a0979b80682e7a906bb5238111b08213671a220b1d1de9`.

seldon-host `4e21caf` (#66) added the Danil account (321 commands, 28 events):
`danil_connect_start`, `danil_connect_status`, `danil_connect_options`,
`danil_disconnect` and the `danil-connect` event.

seldon-host dev `cb4ae57` merged three additions (328 commands, 28 events).
#69 added `danil_client_token` (no parameters) → `ClientToken`
`{token, expires_at, endpoint, computer_id}`, a ten-minute client token of the
owner account the window uses to reach the other computers. #70 added the person
of the Danil account: `danil_account_refresh`, `danil_account_set_photo`
(`{image}`) and `danil_account_remove_photo`. The `Status` of
`danil_connect_status` gains `account_name`, `avatar` and `avatar_source`, and
`get_profile` gains `display_name`, `account_name` and `avatar`; the manifest
keeps only type names, so those fields do not move the hash. #71 added the chat
background the engine remembers: `chat_background`, `choose_chat_background`
and `import_chat_background_data`, plus the
`settings.appearance.background.not_imported` key.

seldon-host `feat/workspace-danil-link` adds workspaces synced with the
computer's own Danil account and the chat background per workspace (332
commands, 28 events): `danil_workspace_link_status`, `danil_workspace_link`
(`{mode?: "owner"}`: always the machine's account) and
`danil_workspace_unlink` (each with an optional `workspace`), and
`set_chat_background` (`{preset, path, dataUrl, veil}`); `chat_background`,
`import_chat_background` and `import_chat_background_data` act on the
workspace of the envelope. There are no other accounts: no device code per
workspace and no `danil-workspace-link` event. This copy is the engine's
manifest byte for byte (seldon-host `1687dbf`).

seldon-host dev `09b5dfd` (#74) makes the workspace the account's, with the
same id on every machine (335 commands, 28 events): `materialize_workspace`,
`ensure_project` and `sync_workspace`; `add_workspace`, `create_project` and
`clone_project` take an optional `id`, and `chat_background` answers `null`
when the workspace has no background of its own. This copy is the engine's
manifest byte for byte (seldon-host dev `09b5dfd`).

seldon-host dev `7569120` (#75) clones from the relay (337 commands, 29
events): `start_project_clone` (the parameters of `clone_project` without its
channel) answers `{operation}` and clones in the background,
`project_clone_status` (`{operation}`) gives the last event of that clone or
`null`, and the `project_clone` event carries `{workspace, operation, phase,
percent, done}` plus `project` or `error` at the end. This copy is the
engine's manifest byte for byte (seldon-host dev `7569120`).

seldon-host dev `9bd80c1` (#76, #77, #79) keeps the same manifest: the engine of
a VM uses the connector's credential, removing an account waits for the CLI that
holds its home, and while the computer is signed in to Danil every workspace is
linked to the account. Pinned in `seldon-runtime.lock` as
`seldon-runtime-v0.2.73-9bd80c1`.

seldon-host `feat/danil-session-per-account` (`658cad2`) keeps one Danil
session per account on a computer, and each workspace belongs to one account
(341 commands, 30 events): `danil_sessions` → `[SessionInfo]`,
`danil_set_default_account` (`{account}`), `danil_workspace_account`
(`{workspace?}`) → `{account, email, signed_in, linked}` and
`danil_workspace_set_account` (`{workspace?, account}`, plus `error?`), and the
`danil-sessions` event. `danil_connect_start` gains `accountHint` and `add`;
`danil_disconnect`, `danil_client_token`, `danil_account_refresh` and
`danil_account_remove_photo` take an optional `account`, and
`danil_account_set_photo` `{image, account?}`. This copy is the engine's
manifest byte for byte; no `seldon-runtime` with it is published yet.

seldon-host `feat/carry-work-1-export-import` (#84, `4870085`) carries work between
machines (347 commands, 30 events): `work_status` (`{project, task?}`),
`work_export` (`{project, task?, operation, includeWork, exclude, files,
full}`; the transfer id is the client's `operation`), `work_read_part`
(`{transfer, offset, size}`), `work_write_part` (`{transfer, offset, data}`),
`work_import` (`{transfer, project, sha256, bytes, probe?, branchAs?}`) and
`work_cancel` (`{transfer}`); `send_message` and `run_shell_command` take
`unwrapSnapshot`. The `work.error.*` keys come from the same branch
(seldon-host docs/carry-work.md).

seldon-host `feat/carry-work-3-no-remote` (#86, `43f9787`) creates a project without
remote from a full bundle (347 commands, 30 events): `work_import` takes
`create` (`{name, id}`).

seldon-host `feat/carry-work-4-sealed` (#87, `c30e399`) seals transfers for the
destination engine (348 commands, 30 events): `work_key` (no parameters) →
`{publicKey}` and `work_export` takes `recipientKey`; `work.error.bad_key` and
`work.error.sealed_open_failed`.

The source is `crates/engine-protocol/commands.json` in `danil-labs/danil-engine`
(here, seldon-host `c30e399` on `feat/carry-work-4-sealed`). The engine pinned in `danil-engine.lock` must
announce this same hash as its `contract`; the `contract` guard
(`scripts/guards/contract.mjs`) compares the three.

`phrase-keys.json`: the catalog keys the engine sends as `Frase` values, taken
from the engine source at `fdf4dd9863a80363a0dd7b15ea21fd6b69e1f4bd`. The `providers.*` keys for `providers.error.other_host` and each host's
`summary` and `vocabulary` come from seldon-host `34ebefa`. The eleven `danil.error.*` keys come from seldon-host
`4e21caf`; `danil.error.not_connected`, `image_too_large`,
`unsupported_image`, `unauthorized` and `unsupported` from `cb4ae57` ([connector.md](https://github.com/danil-labs/danil-engine/blob/dev/docs/connector.md)).
`settings.appearance.background.workspace_missing` comes from `1687dbf`, where
`settings.appearance.background.too_big` also became 700 KB.
`danil.error.account_not_found` comes from `658cad2`.
`chat.notice.mcp_reserved_env` comes from danil-engine `fix/mcp-reserved-env-refs`.
`chat.steer.delivered` comes from `d2266ae` (`fix/mandar-ahora-sin-atoros`).
`mcp.known.notion.requires` and `mcp.known.notion.after` come from `31774ed`
(`feat/notion-mcp-conocido`).

seldon-host `feat/onboarding-engine` (`8f32a29`, `21f5687`) and
`feat/google-drive-integration` (`b831eeb`, rebased on them) add what the
onboarding needs (354 commands, 32 events). Installs: `cancel_install`
(`{operation}`) and `install_size` (`{operation}`), with `operation` one of
`provider:<id>`, `plugin:<id>`, `tool:<id>` or `google-drive`, and the `install`
event `{operation, kind, done, bytes, failure}`; `prepare_runtime` takes an
optional `skip`, uv and Python become optional stages and `remove_tool` accepts
pnpm, bun, agent-browser, uv and python. Accounts: `list_system_sessions`,
`adopt_system_session` (`{provider}`) and `connect_api_key`
(`{provider, key}`). Google Drive through the engine's own rclone:
`google_drive_status`, `install_google_drive`, `start_google_drive_login`,
`finish_google_drive_login`, `cancel_google_drive_login`, `check_google_drive`,
`disconnect_google_drive` and `remove_google_drive`, plus the `google-drive`
event and the `settings.google_drive.*` keys. This copy is
`git show b831eeb:crates/engine-protocol/commands.json` byte for byte.

seldon-host `feat/google-drive-desktop` (`0774f28`, #95) adds Google Drive
through Google's own desktop app on Windows and macOS (357 commands, 32
events): `google_drive_desktop_status` (no parameters) → `{supported,
installed, running, mounts: [{email, path}], installer_bytes}`,
`install_google_drive_desktop` and `open_google_drive_desktop` (no
parameters), the `google-drive-desktop` operation for `cancel_install`,
`install_size` and the `install` event, and the
`settings.google_drive_desktop.*` keys. Linux keeps the rclone commands. This
copy is `git show 0774f28:crates/engine-protocol/commands.json` byte for byte.

seldon-host `feat/modelos-locales` (on dev `41b51c3`, which adds
`google_drive_desktop_status`, `install_google_drive_desktop` and
`open_google_drive_desktop`) adds the local model the tasks use: `set_active_local_model` (`{id}`). The `ModelState` items of
`list_local_models` gain `kind`, `memory`, `machine_memory`, `fits`,
`recommended` and `active`; `install_local_runtime` reports through the
`install` event and is cancelled with `cancel_install`, operation
`local-runtime`; the manifest keeps only type names, so those do not move the
hash.

seldon-host `feat/install-disk-space-check` refuses an install that does not
fit on disk without changing `commands.json`: `common.install.no_space` with
`needed` and `free` in bytes, in the rejection or the `install` event's
`failure`, and as the `no_space` note of `prepare_runtime`.

seldon-host #100 (`ecc364d`, on dev `666f4ac`, which leaves the contract as
`55c729b` had it) adds "Use this computer's GitHub" per workspace (366
commands, 32 events): `set_workspace_host_github` (`{id, enabled}`) →
`Wire<Workspace>`, the `host_github` field of `Workspace` (off by default and
kept on this computer only) and the `providers.github.host_mode.*` keys. Open
sessions pick up the change on their next turn. This copy is
`git show ecc364d:crates/engine-protocol/commands.json` byte for byte.

seldon-host `feat/tarea-vacia` (`3274de5`) lets a task be born empty, without a
turn, to create a file or a folder from the preview before writing to the agent
(367 commands, 32 events): `create_empty_session` (`{provider, project, title,
baseRef?, agent?, space?}`) → `{session, folder}` does what the first
`send_message` does to prepare the task and its working copy (a worktree from
`baseRef` with git, the task's kn copy without git), without a turn. `title` is
provisional: the person's first `send_message` on that task replaces it. This
copy is `git show 3274de5:crates/engine-protocol/commands.json` byte for byte.

seldon-host `integration/plan-multi-machine` (`5b8f29a`: dev with #106, #110,
#108 and #113) is the contract of the multi-machine plan (367 commands, 32
events). #106 and #110 annotate every command without changing any name or
signature: `ids` says which arguments are workspace or account ids, which the
engine checks against the relay envelope and the session's account
(`workspace_mismatch`); `relay: false` refuses a command through the relay
(`set_active_workspace`: the open workspace belongs to each window); and
`scope: "machine"` lets 41 commands run through the relay only for the default
session (else `command_not_allowed` with `{command, scope: "machine"}`). A
relayed call without a workspace answers `command_failed`. #108 adds
`sync_workspace_memory` and removes `retire_memory_entry`.
`create_empty_session` is unchanged apart from `scope: "workspace"`. This copy
is `git show 5b8f29a:crates/engine-protocol/commands.json` byte for byte; no
`seldon-runtime` with it is published yet.

seldon-host `fix/carpetas-nuevas-en-documentos` (`8cb37ac`) adds an optional
`directory` to `create_project` (`{name, workingDirectory?, space?, id?,
directory?}`): where a folder created from scratch is born when the person picks
a location other than the workspace default. Without it nothing changes. The
same commit makes that default the person's Documents folder
(`<Documents>/Terminus`) instead of one inside the engine's data.

seldon-host dev `340fe91` (#119) folds heavy and ignored folders in the task
tree (369 commands). `tree_folder` (`{project, session, tree, path, offset}`)
and `preview_tree_folder` (`{project, path, offset}`) → `PaginaDeCarpeta`
`{paths, folders, next, total}` give one level of a folded folder, 300 entries
per page. `CarpetaDelArbol` gains `lazy` and `ignored`; the manifest keeps only
type names, so those fields do not move the hash. This copy is
`git show 340fe91:crates/engine-protocol/commands.json` byte for byte.

Endpoint, selection and StreamPage extend the transport; they do not convert
domain data. The token travels in RPC1 only between authenticated local
processes, read from a protected file; it is never handed to the webview.

seldon-host `feat/mcp-oauth-terminus` moves the «don't use» choice for Google
Drive for desktop from the window to the engine, which tells agents which
drives they can use: new `set_google_drive_desktop_use` (`{used}`) and
`DesktopStatus.unused`. 368 commands, 32 events.

seldon-host `feat/referencias-zotero-mendeley` (`3fbe495`, merged with dev `3464f3d`, #120) connects the person's reference libraries (377 commands, 33 events). Zotero, on this machine: `zotero_status` → `{installed, running, version, local_api, installer_bytes}` (`local_api`: `ready`, `disabled` when Zotero's local API is off, `unsupported` for Zotero 6, `unavailable` when Zotero does not answer), and `install_zotero` and `open_zotero` with `scope: "machine"`; `install_size` and `cancel_install` take `"zotero"` and progress goes through the `install` event. Mendeley, in the cloud with the workspace's account: `mendeley_status` → `{app_installed, configured, connected, account, signing_in}`, `mendeley_login` → `{url}`, `cancel_mendeley_login` and `disconnect_mendeley`, all with `{workspace?}`. New event `references` (`{workspace, library, ok, failure}`). This copy is `git show 3fbe495:crates/engine-protocol/commands.json` byte for byte; no `seldon-runtime` with it is published yet.

seldon-host `fix/referencias-solo-zotero` (`66321d9`, on dev `c693504`) removes Mendeley: References keeps only Zotero (373 commands, 32 events). `mendeley_status`, `mendeley_login`, `cancel_mendeley_login`, `disconnect_mendeley` and the `references` event (only the Mendeley login published it) are gone. This copy is `git show 66321d9:crates/engine-protocol/commands.json` byte for byte; no `seldon-runtime` with it is published yet.

seldon-host `fix/zotero-busqueda-y-bib-vinculado` (`83d6d51`, on dev `15d08e7`) lets a project `.bib` follow Zotero (376 commands, 32 events): `zotero_bib_links` and `sync_zotero_bibs` (no parameters) → `Vec<VinculoBib>` (`{archivo, coleccion?, ids?, sincronizado?, fallo?}`) and `unlink_zotero_bib` (`{path}`), all with `scope: "workspace"` on the current workspace. This copy is `git show 83d6d51:crates/engine-protocol/commands.json` byte for byte; no `seldon-runtime` with it is published yet.

seldon-host `feat/account-spaces` shares spaces through the Danil account (377 commands, 32 events, on dev with the Zotero `.bib` links): new `share_space` (`{id}`) → `Space`, which publishes an existing space to the workspace's account so every machine keeps it with the same id; `Space` gains `account` (shared). Spaces created in a workspace linked to its account are shared from birth; spaces that existed before stay on their machine. This copy is that branch's `commands.json` byte for byte; no `seldon-runtime` with it is published yet.

seldon-host `feat/deferred-actions` (`0c867e2`, on dev with `feat/account-spaces`) marks the five light task actions the Danil Machines relay may queue while the machine is off with `deferrable: true`: `set_task_archived`, `delete_session`, `rename_session`, `set_session_pinned` and `move_task_to_space` (377 commands, 32 events; no signature changes). They must match `DEFERRED_COMMANDS` in `packages/platform-client/src/machine.ts` and in the danil-labs/computers relay.

seldon-host dev `e567260` merges the Danil account's credentials (#145) and GitHub in the account (#144), on top of the chat visuals by parts (391 commands, 32 events). Credentials, all with `scope: "workspace"` on the request's workspace: `account_credentials_list` → `{credentials, recipients, local_only: [{slot, kind, provider, label, hint, upload_error?}]}`, `account_credentials_upload` (`{slots}`) → `{uploaded, failed: [{slot, error}]}`, `account_credential_delete` (`{credential}`), and `account_credential_remove_machine` / `account_credential_restore_machine` (`{credential, computer}`) → the credential; `sync_account_credentials` and `reseal_account_credential` are for the connector. GitHub: `github_account_status`, `github_account_authorize`, `github_account_installations`, `github_account_set_areas`, `github_account_disconnect` and `github_account_changed`. Errors are `credentials.error.<code>`. This copy is `git show e567260:crates/engine-protocol/commands.json` byte for byte; no `seldon-runtime` with it is published yet.

The `feat/activity-logs` engine (`3e7748f`) extends dev `714e4c1` with four workspace-scoped invocations (`run_activity_command`, `list_activity`, `read_activity`, `read_activity_log`) and the `activity` event (395 commands, 33 events). All earlier command descriptors are unchanged. This copy matches the engine manifest byte for byte. Maintenance output is persisted outside task sessions and is read in bounded pages.

The window snapshot is byte-identical to seldon-host dev `437a280`,
`crates/engine-manifest/commands.json`. It includes durable pending revisions,
handler approvals and quarantine routes. The public projection in
engine-protocol `e3199a5` is for the CLI and is not the window manifest.
A compatible published engine remains required before a desktop release.

seldon-host `release/train-2026-10-30` (`b8e7fcd`) adds the four admin CLI routes
`executor release status|stage|activate|rollback` (553 entries; invocations,
events and the other routes unchanged). The window invokes none of them. This
copy is `git show b8e7fcd:crates/engine-manifest/commands.json` byte for byte; no
`seldon-runtime` with it is published yet.

danil-engine `85335139` (release 0.3.1, `seldon-runtime-v0.3.1-85335139`) keeps
553 entries and 37 events. Since #355 the CLI route `skill list` accepts the flag
`agent`, which changes the hash to `46798e86…`. The window invokes no CLI route.
That revision matches `git show 85335139:crates/engine-manifest/commands.json` byte for byte.

danil-engine `51b36933` (`chore/retira-comandos-configuracion-legados`, #541)
retires the legacy Settings commands left without callers after removing
Machines and Project Secrets: `list_dependencies`, `service_prepare_update` and
`service_cancel_update` leave `commands.json` (547 entries, 36 events; SHA-256
`3aa165a22b88d4c99d30f93776c37468e9f017d201477019eaa1bba2717ccdad`). Outside
the hash, `extensions/secrets_v1.json` is retired completely (`env_secret_set`,
`env_secret_remove`, `env_secrets_list`, `secret run`, feature `secrets_v1`)
while active MCP secrets (`${secret:mcp/...}`) remain intact, and
`extensions/orchestrators.json` drops `local_orchestrators_v1`
(`local_orchestrator_connect`, `list_local_orchestrators`,
`local_orchestrator_disconnect`) while keeping `external_connections_v1` and
`task_result_v1`. This copy is `git show 51b36933:crates/engine-manifest/commands.json`
byte for byte.

danil-engine `origin/dev` (merging #608 `workspace_projects_v1` and #609
`refactor/remove-ports`) retires `list_ports`, `close_port`, `close_process`
and `github_account_set_areas` from `commands.json` (543 entries, 36 events;
SHA-256 `c709fce517516b3530a0979b80682e7a906bb5238111b08213671a220b1d1de9`).
This copy is byte-identical to the engine's `crates/engine-manifest/commands.json`;
no `seldon-runtime` with it is published yet.

Handler and peer error keys come from the CLI catalogs at seldon-host
`437a280` (`crates/terminus-cli/src/messages.{es,en}.json`); the window completes
the Spanish translations. Pending error codes come from that engine
(`runtime/chat/durable_pending.rs`) and use window-authored ES/EN phrases.

## Extensions (outside the hash)

`extensions/*.json` are byte copies of seldon-host
`crates/engine-manifest/extensions/`. They hold additive engine commands that
do not enter the compatibility hash (decision of 2026-10-29 on additive
commands). `commands.json` and its SHA-256 do not change when an extension does.
The window dispatches extension commands like contract ones; an engine without
them answers that the command is unknown, and only that feature turns off.

- `orchestrators.json`: external orchestrators (remote connections, `task result`,
  features `external_connections_v1` and `task_result_v1`), originally from
  seldon-host PR #239 and updated from danil-engine PR #541 (`51b36933`) to
  retire `local_orchestrators_v1`, SHA-256
  `1ce6b50b9ca02ea45f884c5c2cd6db20a45901f2fb60ac746bc6844ecbf9e507`.
- `engine_update_v1.json`: remote engine update (`engine_update_status`,
  `engine_update`), feature `engine_update_v1`, from seldon-host PR #252
  (`feat/engine-update` 7318646).
- `machine_usage_v1.json`: usage per task (`stop_task_processes`, the
  `machine-usage` event and the additive `machine_resources` fields), feature
  `machine_usage_v1`, from seldon-host PR #255 (`feat/machine-usage` 8c2ad2b).
- `artifact_parts_v1.json`: `artifact_read_part`, the bytes of a sealed artifact
  version in parts, so a window downloads a document from a task on another
  machine (seldon-host `feat/artifact-read-part`).
- `tree_parts_v1.json`: `tree_read_part`, the bytes of any file of a task tree
  in parts, read from disk, so the web and the phone play video and audio and
  download files, also through the relay (seldon-host `feat/tree-read-part`
  9b8e0af), SHA-256
  `f1bd7978ed0ac5113a4a6e385efcabcbc77dee685cca49af83eabe8b0e346f8b`.
- `session_model_v1.json`: `set_session_model`, which saves the model and the
  effort the person picked in the composer chip in `session.model` and
  `session.effort` for the next turn, also through the relay (danil-engine#371,
  dev `1a3b4438`), SHA-256
  `b8ca109ae22758520341b5c2cca1911b2ccbfeee74e84c72595543eaae72d413`.
- `light_state_machines_v1.json`: `state_machines`, `state_copy` and the
  `state.copy_changed` event: the workspaces the other machines of every Danil
  session on this engine serve, plus this engine's own with name and logo,
  from a view rebuilt when something changes; the desktop rail comes only
  from it, and the task bar reads the other machines' tasks and projects from
  `state_copy`; local window only, `relay: false` (danil-engine#415, dev
  `a4ae143f`; description updated by danil-engine `feat/state-machines-rail`),
  SHA-256 `73815aefd12c12e3fcbb55e1e9e9f2dc1db2c603b509486b24e9f5b1d1b17282`.
- `light_state_v1.json`: `state_manifest`, `state_resource` and the
  `state.changed` event: this machine's task and project index per workspace,
  with `not_modified` for the version the window already has; the task bar of
  this machine reads `state_resource tasks` (danil-engine#406, dev `a4ae143f`),
  SHA-256 `9cef09b72f6bbf2d7129bb93994959c56b15b1725d165d8f8dd0d472195d2cff`.
- `account_workspace_v1.json`: `create_account_workspace` and `account` on `list_workspaces` rows (danil-engine#455), copied from danil-engine dev `8926eb0a`,
  SHA-256 `ee559348f09454bd3dd702eeff5cea2a259cc509ce6f3841a8bfe17edc3f2444`.
- `account_requests_v1.json`: the CLI route `account request`, `account_request_take`, `account_request_settle` and the `account.request` event (danil-engine#471, #473), copied from danil-engine dev `e46f5d7c`,
  SHA-256 `7d9b6eb4a020104a5798cff816f7b14f27d262d46d2266ec3e03c9c5c542d3de`.
- `account_transfer_v1.json`: `reseal_account_workspace` (danil-engine#470), copied from danil-engine dev `e46f5d7c`,
  SHA-256 `2a914059b1b5a04700b48511f6caa355ccb2ea2e2c57533b93cb50a5a9f5c5d9`.
- `free_router_platform_v1.json`: the TW#72 platform pass: `set_free_router_union`, `free_router_binding`, `prove_free_router_binding`, `set_free_router_grant`, `clear_free_router_grant`, `release_free_router_owner` (danil-engine#468), copied from danil-engine dev `e46f5d7c`,
  SHA-256 `477ab9298ea8e74717d280f04385fc464d09bbd045ce73b23494392884f8a7ca`.
- `account_adoption_v1.json`: `adoption_candidates` and `adopt_account_workspace` (danil-engine#469), copied from danil-engine dev `2cf5e5bb`,
  SHA-256 `ab06a5f1a733a8a1e9533151db8e44b3de35cbaec21119a122ed161e1ba1f976`.
- `account_adoption_proof_v1.json`: `adoption_proof`, the possession proof for `POST /v1/workspaces/adopt` (A17), (danil-engine#481), copied from danil-engine dev `40f5bc9c`,
  SHA-256 `3c957da1463df967f551f8f82746e99158511bdf7ee2787f587fd9564f36d5d6`.
- `chat_queue_v1.json`: `get_turn`, `stop_turn_if`, `queue_resume`, `clientMessageId` on `send_message` and `engineDispatch` on `save_queue`; the engine dispatches a task's queue only with `chat_queue_dispatch_v1` and when the window asks for it, and stops only the visible turn (terminus-workspace#357), copied from danil-engine `feat/cola-en-el-motor` `315e2266`,
  SHA-256 `b1593d7d55434f07a0b4b7e306b1df9ce5486b171e4bd6fd66163364483606de`.
- `person_session_v1.json`: `person_session_login`, `person_session_login_complete`, `person_session_status`, `person_session_logout`, `person_session_select_organization`, `person_session_fetch` (including `workspaceId?` and feature `person_session_plugin_proxy_v1`) and the `person-session` event: the person's session lives in the engine (terminus-workspace decision 2026-11-20-sesion-en-el-motor; danil-engine#504), updated from danil-engine `feat/person-session-plugin-proxy` `3ad6d37f`,
  SHA-256 `adc85fd253cdf334285f6b7e2b047abe0248ba2985519b49e763cd7300c1914b`.
- `person_session_messaging_sse_v1.json`: `person_session_sse_open`, `person_session_sse_close` (feature `person_session_messaging_sse_v1`) and the `person-session-sse` event: real-time messaging SSE stream for Danil Desk Mode 1 `proxy` (no tokens in webview/iframe), copied from danil-engine `feat/person-session-messaging-sse` `df0aef13`,
  SHA-256 `278ca5fcbefd69e8a44253370adecaabb38ba0142f6e771bc13fb8a3ea4673f9`.
- `connected_machines_v1.json`: `danil_connected_status` and `danil_connected_detach`: the engine enrolls itself in each organization of the session (danil-engine#504), copied from danil-engine `feat/maquinas-conectadas` `1e96f512`,
  SHA-256 `c9fe6c5231d7367319baef17eb42219c5c1d92d8b7bfc0a23f97a30504d0b678`.
- `engine_adoption_v1.json`: `engine_adoption_status`, `engine_adoption_retry` and the `engine-adoption` event: the engine adopts its local workspaces into the personal organization (danil-engine#504), copied from danil-engine `feat/maquinas-conectadas` `1e96f512`,
  SHA-256 `67bbaf7c85962e7d19275dcf40310bfe98eb257355951e1e1dbb05f0c7ad510f`.
- `account_rename_v1.json`: `rename_account` (`custom_label` persisted in `meta.json` so user-chosen names survive identity discovery, danil-engine#533), copied from danil-engine `feat/antigravity-identity-and-account-rename` `0f0cf070`,
  SHA-256 `6e13ca78f685db33cfa5e9f7cfccc19e0a59aeda233d0d5d7626f52b1b9ef991`.
- `local_extensions_v1.json`: `local_extension_list`, `local_extension_install`, `local_extension_uninstall` and `local_extension_sync` (danil-engine#750, #751), copied from danil-engine dev `33745465`,
  SHA-256 `630972003a56de70bf8e1313632f8b39cdfbbdb5eadfa7673a6ba81c92d3f7a5`.
- `browser_v1.json`: adds `browser_take_control`, `browser_release_control`, `browser_stop_agent`, `browser_approve_domain` and `browser_deny_domain`, and the `controller`, `agent_connected` and `approval_needed` fields of the `browser` event (danil-engine#771), copied from danil-engine dev `ddf92ffe`,
  SHA-256 `67a6e463497317e70608f5d469f47d505c7077abcf2442ff16170e27c8c958c8`.
- `browser_v1.json`: adds `browser_viewer(sessionId, active)` (danil-engine#776): the window turns the live screencast off when it hides and on when it shows again, copied from danil-engine dev `bd6f2fa6`,
  SHA-256 `82baa7ed59503b280032f1b21ea31149226a42c7b67dc589a1d80d984692b7a6`.
