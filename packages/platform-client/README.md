# @danil/platform-client

## Qué hace
Cliente HTTP tipado y único para el borde `/v1` de Danil.
Implementa reintentos automáticos para 404, 429, 501 y 503 (regla R10), gestión de sesión y contexto (`X-Danil-Session`), idempotencia (`idempotency.ts`), lectura compartida (`shared-read.ts`) y el cliente oficial de máquinas (`machines.ts`).

## Qué expone
Exporta desde `src/client.ts` y los módulos de dominio en `src/`:
- Transporte principal (`client.ts`): `edgeFetch`, `edgeUntil`, `platformFetch`, `setEdgeContext`, `edgePath`, `onEdgeProblem`, `cancelEdgeWrites`, `nextDelay`, `ORGANIZATION_CHANGED`, `Patience`, `EdgeMethod`, `EdgeRefusal`, `EdgeReply`.
- Lectura compartida (`shared-read.ts`): `SHARED_READ_FRESH_MS`, `sharedRead`, `sharedReads`.
- Idempotencia (`idempotency.ts`): `newIdempotencyKey` (una llave nueva por operación lógica con `crypto.randomUUID()`) y `withIdempotencyKey` (añade `Idempotency-Key` a las cabeceras salvo que ya venga, sin distinguir mayúsculas). Lo usan `edgeUntil`, `machines.ts`, `treasury.ts` y `credentials.ts`.
- Dominios generados del contrato OpenAPI (R2 y R7):
  - `machines.ts` (`machinesClient`, `machineToComputer`, `wokeOf`, `CAPABILITIES_PATH`, `capabilitiesUrl`, `DEFAULT_RELAY_ORIGINS`, `Machine`) y `machines-config.ts` (`Admission`, `MachinesAnswer`, `MachinesConfig`, `MachinesTransport`).
  - `identity.ts` (`me`, `selectOrganization`, `fetchIdentityMe`, `sendIdentityMe`, `selectOrganizationWithContext`, `probeIdentityMe`, `fetchEdgeOrganizations`, `selectEdgeOrganization`, `fetchSessionsCatalog`, `SESSION_ROUTES`, `SHARED_SESSION_READS`, `Me`).
  - `workspaces.ts` (`workspaces`, `getWorkspaces`, `selectWorkspace`, `workspaceCatalog`, `sessionWorkspaceCatalog`, constantes y constructores de rutas `/v1/workspaces*`, `Workspace`, `WorkspaceList`).
  - `organization-access.ts` (`readPlanAccess`, `peekPlanAccess`, `clearPlanAccessCache`, `parsePlanAccess`, `readCreditsSplit`, `parseCreditsSplit`) y `plan-rules.ts` (`hasBusinessChannels`, `isPlanUpgradeRequired`, `planDisplayName`, `formatOrganizationLabel`, `buildBridgeOrgContext`): el plan visible de la organización del contexto (`plan_key`, `state`, `edition`, `payer.is_you`) y su saldo comprado/incluido. Esta lectura sirve solo para mostrar etiquetas/recorrido/avisos de vencimiento y `planKey`/`planLabel` del puente; ninguna decisión de permitir o bloquear conexiones de canales sale de aquí (autoridad única: el servidor vía el scope `messaging:channels:connect`). `hasBusinessChannels` queda reservado al nombre comercial Business y Enterprise; `isPlanUpgradeRequired` reconoce `403 plan_upgrade_required` del servidor. Lee con el `X-Danil-Session` real en web y en Desk (`GET /v1/billing/organization`), comparte las lecturas simultáneas del mismo contexto, guarda solo respuestas buenas 30 s, reintenta 3 veces lo pasajero (5xx, 429, red) con jitter y cancelación, y descarta una respuesta de otra organización. `edition` está sin verificar en despliegue (fuera del contrato vendorizado).
  - `billing-route.ts`: `billingHref(orgId?, origin?)` (`/billing` o `/billing?org=<orgId>` con `return=desk` en Desk) y `reactivateHref(org, plan?, origin?)` para «Reactivar plan»/«Reactivar Pro».
  - `treasury.ts` (`CREDITS_BALANCE_PATH`, `readCreditsBalance`, `billingV2`, `availableDanilCredits`, `creditsBalanceReads`, `PromotionCodeFormatError`) y `treasury-config.ts` (`GroupReply`, `PlanChoice`).
  - `credentials.ts` (`webCredentialSource`: adaptador web con cookie, CSRF e `Idempotency-Key` hacia `account-credentials.ts`).
- Paquetes de agentes (`workspace-agents.ts`, #1330): `workspaceAgentsFiles`, `readWorkspaceAgentsFile`, `seedWorkspaceAgents`, `workspaceAgentsPath` y sus tipos (`WorkspaceAgentsTree`, `WorkspaceAgentsSeed`, `WorkspaceAgentsAnswer`). No reintentan: contestan `not_yet` y reintenta `features/settings`.
- Archivos de tareas sin tope (contrato de archivos sin límite; detalle en [docs/API.md](../../docs/API.md#subidas-de-archivos-de-tareas-srcuploadsts-srcmultipartuploadts-srcpartsdownloadts)):
  - `uploads.ts` (#1322, #1324): `uploadsClient` (las cinco rutas: `create`, `parts`, `status`, `complete`, `abort`), `putUploadPart` (el `PUT` de una parte a S3 con `XMLHttpRequest`), `edgeUploadSend`, `accountWorkspaceOf`, `uploadWorkspaceOf`, `isUploadRoute`, `UploadsUnavailable`, `UploadIncomplete`, `PartPutFailure` y los tipos `Upload`, `UploadPartUrl`, `UploadedPart`, `UploadedFile`, `UploadState`, `UploadSend`, `UploadRefusal`.
  - `multipartUpload.ts` (movido de `features/chat` en #1337): `uploadMultipart` (4 partes a la vez, reintentos, URL nueva si vence, reanudación por `resumeKey`), `partRange`, `fetchToMachine` (la máquina baja la URL por `attachment_fetch_*`), `FetchFailure` y los puertos `UploadPorts`, `FetchPorts`.
  - `partsDownload.ts` (#1337): `uploadFromEngine` y `enginePut` (el motor sube cada parte con `artifact_upload_part` o `tree_upload_part`), `DOWNLOAD_URL_FEATURE` (`download_url_v1`).
  - `client.ts` añade `currentEdgeSession()` (el contexto del grupo activo en la web; `null` en Desk).
- Módulos incorporados en F4.4 (retirando las dependencias hacia `@danil/computers` y `apps/desktop/src/**`):
  - `edge.ts`: transporte HTTP web por cookie HttpOnly y CSRF (`edgeTransport`, `edgeIdentity`, `EdgeTransport`, `EdgeDeployment`, `EdgeError`, `EdgePerson`, `personOf`).
  - `organizations.ts`: selector tolerante de organización sobre `/v1/identity/organizations` y `select` (`createOrganizationSelection`, `announcesOrganizations`, `isOrganizationSelectionRequired`, tipos `Organization`, `OrganizationSource`, `OrganizationState`, `OrganizationSelection`). `choose` agrega a la lista la organización que devuelve `select` (una Team recién pagada aparece al instante), `rename` actualiza un nombre ya guardado sin releer, y `capabilities` se pide solo hasta confirmar `identity.organizations` (`stop` vuelve a comprobarla). `features` (lo que incluye el plan) decide la entrada a Harness en Web, Desk y teléfono; si no viene, queda la regla por tipo de organización y nunca se lee como «nada incluido».
  - `github.ts`: GitHub de la persona en `/v1/credentials/github*` (`platform/credentials-v1`): `githubStatus`, `githubAuthorize`, `disconnectGithub`. Va en la carga inicial de la web.
  - `github-accounts.ts` (fuera de la carga inicial): el pool de cuentas de la organización y la cuenta del workspace (`listGithubAccounts`, `setDefaultGithubAccount`, `disconnectGithubAccount`, `getWorkspaceGithubBinding`, `setWorkspaceGithubBinding`, escrituras con `Idempotency-Key`), `deskGithubSource` (Desk por `danil_edge_fetch`) y sus lectores. Los tipos del pool salen del OpenAPI generado.
  - `capabilities.ts`: lectura tolerante de `GET /v1/capabilities` (`capabilityList`, `announces`, `mayCall`, `CapabilityList`).
  - `space-order.ts`: orden compartido de spaces del workspace vía `PATCH /v1/workspaces/{id}` (`spaceOrder`, `arrangeSpaces`, `createSpaceOrderSource`, `SpaceOrderSource`).
  - `workspace-assets.ts` (assets de workspace): contrato `WorkspaceAssetsSource`, `WorkspaceAssetKind` (`logo` | `background`) y `AccountChatBackground`.
  - `workspace-spaces.ts`: catálogo versionado de spaces por workspace en `/v1/workspaces/{id}/spaces` (`workspaceSpacesClient`, `workspaceSpacesForEngine`, `readContextSpaces`).
  - `connections.ts`: cliente MCP N1 del borde en `/v1/connections*` (`listMcpConnections`, `getMcpConnection`, `patchMcpConnection`, `revokeMcpConnection`, `listMcpConnectionAudit`, `deskMcpConnectionsTransport`, `webMcpConnectionsTransport`).
  - `extensions.ts`: cliente de extensiones `/v1/extensions/*` (`listExtensions`, `getResolvedExtensions`, `installExtension`, `removeExtension`, `listExtensionProposals`, `approveExtensionProposal`, `rejectExtensionProposal`, `registerPrivateExtension`), caché local de 24 h por `organization_id`, degradación segura para plugins de primera parte ante Hub no disponible y evento reactivo `danil:extensions-changed`. (`messaging-proxy.ts` expone `isInventoryProxyPath` para que `PluginFrame` bloquee el dominio de Inventario cuando no está instalado.)
  - `memory.ts`: memoria versionada del workspace en `/v1/workspaces/{id}/memory/*` (`memoryFiles`, `readMemoryFile`, `memoryHistory`, `writeMemoryFile`, `deleteMemoryFile`, `MemorySource`).
  - `seal.ts`: sellado `TERMINUS-SECRET/1` con WebCrypto X25519 + HKDF-SHA256 + AES-256-GCM (`canSeal`, `sealCredential`, `sealForRecipients`, `SEAL_MAX_BYTES`, `fromBase64`, `toBase64`).
  - `billing-route.ts`: rutas y estado de retorno en `sessionStorage` para `/billing` (`BILLING_LOGIN_KEY`, `BILLING_PAYMENT_KEY`, `billingHref`, `rememberBillingLogin`, `rememberBillingReturn`).
  - `api.ts`, `machine.ts` y `account-credentials.ts` (movidos de `packages/computers` en p4-4a): utilidades `bearerCall`/`apiUrl`/`errorCodeOf`, estados de máquina (`MachineState`) y cliente/normalización de `/v1/credentials/workspaces/{ws}/accounts` (`listCredentials`, `putCredential`, `deleteCredential`, `removeCredentialMachine`, `restoreCredentialMachine`). En `packages/computers` solo quedan shims de reexportación para `apps/mobile` y pruebas heredadas.

## Qué consume
- Fetch HTTP nativo hacia el borde `/v1`.
- `@danil/engine-client` (para ejecutar peticiones vía comando RPC1 `danil_edge_fetch` en Desk).
- `schema.ts` (validación en tiempo de ejecución de `treasury.ts`, comprobada contra el contrato generado con `fits<C>()`).

## Qué contratos toca
- Rutas del borde `/v1`:
  - `/v1/capabilities`
  - `/v1/credits/balance`, `/v1/credits/transactions`, `/v1/credits/purchases*`, `/v1/billing/*`
  - Dominio identidad: `/v1/identity/contexts`, `/v1/identity/csrf`, `/v1/identity/login`, `/v1/identity/logout`, `/v1/identity/me`, `/v1/identity/organizations`, `/v1/identity/organizations/select`, `/v1/identity/sessions`, `/v1/identity/sessions/catalog`
  - Dominio workspaces: `/v1/workspaces`, `/v1/workspaces/{id}`, `/v1/workspaces/{id}/spaces`, `/v1/workspaces/{id}/memory/*`, `/v1/workspaces/{id}/agents/{files,file,seed}`, `/v1/workspaces/{id}/uploads`, `/v1/workspaces/{id}/uploads/{upload}` (`GET`, `DELETE`), `/v1/workspaces/{id}/uploads/{upload}/{parts,complete}`, `/v1/workspaces/adopt`, `/v1/workspaces/adopt/challenge`, `/v1/workspaces/promo/redeem`, `/v1/workspaces/select`
  - Dominio máquinas: `/v1/machines`, `/v1/machines/{id}`, `/v1/machines/{id}/start`, `/v1/machines/{id}/tickets`, `/v1/operations/{id}`
  - Dominio credenciales y conexiones: `/v1/credentials/workspaces/{ws}/accounts*`, `/v1/connections*`
  - Dominio extensiones: `/v1/extensions`, `/v1/extensions/resolved`, `/v1/extensions/{id}/install`, `/v1/extensions/{id}`, `/v1/extensions/proposals`, `/v1/extensions/proposals/{proposal_id}:{approve,reject}`, `/v1/extensions/private`
- Cabecera `Idempotency-Key` en toda escritura: `edgeUntil`, `/v1/machines` (start y tickets), billing y las cuatro escrituras de `/v1/credentials/workspaces/{ws}/accounts` (`PUT`, `DELETE`, `DELETE …/machines/{machine}`, `POST …/restore`). Quien reintenta repite la misma llave.
- Cabecera `X-Danil-Workspace` en las rutas de subidas, igual al id de la ruta (`uploadWorkspaceOf`; la ponen `packages/session/src/web-session-contexts.ts` en la web y Rust en Desk).
- URL prefirmadas de S3: solo `https://`, nunca se registran (llevan firma).
- Comandos RPC1 del motor: `danil_edge_fetch`; por los puertos de `multipartUpload.ts` y `partsDownload.ts` (los pasa quien llama): `attachment_fetch_start`, `attachment_fetch_status`, `attachment_fetch_cancel`, `attachment_upload_part` (`attachment_url_v1`), `artifact_upload_part` y `tree_upload_part` (`download_url_v1`).

## Contrato vendorizado (R2 y R7)
- `contract/openapi.json`: copia literal de `platform/openapi.json` de `danil-labs/danil-contracts`; el commit está en `contract/PIN`.
- `node packages/platform-client/scripts/generate.mjs` regenera `src/generated/types.ts` (esquemas de las operaciones de cada dominio de `DOMAINS`) y `src/generated/contract.ts` (`CONTRACT_HASH`, `OPERATIONS`). Con `--check` falla si están desactualizados.
- Para subir el contrato: copia el archivo del nuevo commit, actualiza `PIN` y regenera. R7 (`verify-front`) falla si `CONTRACT_HASH` no es el sha256 del archivo.
- `contract/billing-v2/`: copia literal de `platform/billing-v2/openapi/public.openapi.json` y de `platform/billing-v2/schemas/common.v1.schema.json` (sus `$defs`), del commit que su línea de `PIN` indica. Generan `src/generated/billing.ts` aparte porque sus nombres chocan con los de platform; su hash es `BILLING_CONTRACT_HASH`.
- Dominios generados: **machines** (`machines.ts` reexporta `Machine`; la configuración, el transporte y `MachinesAnswer` viven en `machines-config.ts`), **identity** (`Me`, `SelectOrganizationResponse`), **workspaces** (`Workspace`, `WorkspaceList`, `SelectWorkspaceResponse`), **treasury** (`Catalog`, `OrganizationBilling`, `Balance`, `Checkout`, `CheckoutStatus*`, `Purchase`, `PortalSession`, `TransactionPage` con `fits<C>()` y `treasury-config.ts`) y **credentials** (`credentials.ts` + `account-credentials.ts`; el pool de GitHub en `github.ts`).

## Estado del plan
- Fase 2.3 (R12 = 0): cerrado; las features solo importan `platform-client` desde `queries/`.
- Fase 4.2 (R2 y R7): cerrado; machines, identidad, workspaces, treasury y credenciales salen del OpenAPI vendorizado.
- Fase 4.4: cerrado; 0 imports desde `packages/**` hacia `apps/desktop/src/**`, `@danil/computers` y `@danil/fleet`.
