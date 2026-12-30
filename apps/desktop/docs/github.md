# GitHub de la persona

La persona conecta una o varias cuentas de GitHub por organización con OAuth. Las
conexiones viven en el servicio `credentials` (contrato `platform/credentials-v1`)
detrás del borde, y cada workspace usa la predeterminada, una cuenta o ninguna.
Danil no elige áreas ni repositorios: el alcance es el de la cuenta en GitHub.

## Rutas

| Ruta | Respuesta |
|---|---|
| `GET /v1/credentials/github` | `{connected, status, login, avatar, version}` (plano) |
| `POST /v1/credentials/github/authorize` (`{return_to?}`) | `{url, expires_at}` |
| `DELETE /v1/credentials/github` | `{ok: true}` |
| `GET /v1/credentials/github/accounts` | `{accounts: [{credential_id, login, avatar_data_url, status, is_default, app_kind, permissions_url?, organizations?}], github_user_connections}` |
| `PUT /v1/credentials/github/accounts/{id}/default` | `{account}` |
| `DELETE /v1/credentials/github/accounts/{id}` | `{ok: true}`; sus workspaces quedan en `none` |
| `GET`/`PUT /v1/credentials/workspaces/{ws}/github` (`{mode: default\|account\|none, credential_id?}`) | `{mode, credential_id, effective}` |

Los errores son `application/problem+json` con `code` (`github_not_connected`,
`github_reauthorize`, `github_unavailable`, `github_disabled`,
`github_token_quota_reached`, `github_workspace_blocked`,
`github_account_required`, `invalid_session`). El pool y la cuenta del
workspace no pasan por el motor: la web usa la cookie y la ventana
`danil_edge_fetch` (`packages/features/settings/src/queries/github-accounts.ts`). La web llama al borde con la cookie
(`packages/session/src/github-account.ts`, sobre `webCredentialSource`). La
ventana llama a los comandos del motor `github_account_status`,
`github_account_authorize` y `github_account_disconnect`, que devuelven ese mismo
JSON. El cliente y sus lectores están en `packages/platform-client/src/github.ts`,
y los del pool en `packages/platform-client/src/github-accounts.ts`.
Ningún cliente lee `/v1/credentials/github/installations` ni `install_url`: la
interfaz de instalaciones de la GitHub App se retiró.

## Conectar

1. Abre Configuración → Control git → GitHub y conecta la cuenta.
2. Aprueba en el navegador.
3. Al volver a Danil, la tarjeta lista la cuenta.

## La tarjeta

«Cuentas de la organización» lista cada cuenta (`GET /v1/credentials/github/accounts`)
con «Predeterminada» o «Reconectar» y un menú con «Hacer predeterminada» y
«Desconectar»; «Conectar otra cuenta» abre GitHub y espera a que aparezca una
cuenta nueva. «Cuenta en este workspace» elige la del workspace activo:
«Predeterminada (@login)», una cuenta o «Ninguna».

No hay otra vista: mientras la lista carga, la misma tarjeta enseña la cuenta
conectada según `GET /v1/credentials/github` y un indicador. Si la lista falla o
llega vacía, la cuenta sigue ahí con «Desconectar» y un aviso dice el motivo y
ofrece «Reintentar»; el código queda en la consola (`[github] accounts not read`).

«Aprobar organizaciones» sale una vez, en la cabecera, si una cuenta `oauth_app`
activa trae `permissions_url`; abre esa página de GitHub (solo `https://github.com`).
Durante los 10 minutos siguientes, cada regreso a la ventana relee las cuentas y,
en Desk, llama `github_account_changed`. Bajo cada cuenta `oauth_app` con
`organizations`, «Organizaciones autorizadas (n)» empieza plegada y abre una lista
con scroll; sin el campo no se muestra nada.

En Desk, al elegir la cuenta del workspace, cambiar la predeterminada, desconectar
una cuenta o conectar otra, la ventana llama `github_account_changed` con el
workspace del motor en cuanto el borde confirma el cambio
(`notifyGithubAccountChanged`, `packages/session/src/gitHosts.ts`).
El motor tira su token guardado, y `git` y `gh` usan la cuenta nueva sin esperar a
que venza. Si el aviso falla no se muestra: el cambio ya está guardado y el motor
también lo recibe por `credentials.changed`, que es el único camino desde la web y
el teléfono.

Sin sesión, la conexión local de la App Danil (`source = "device"`) dice «Solo
en esta máquina» y ofrece «Iniciar sesión». Una conexión de la App anterior
(`source = "legacy"`) pide volver a conectar con Danil. Los proveedores se
listan en este orden: GitHub y Bitbucket.

## gh opcional

La conexión de GitHub no necesita `gh`. En Configuración, «Herramientas para
agentes» está plegado y permite descargar una versión compatible si un agente
la necesita. Los errores de descarga siguen visibles al plegarlo y una versión
incompatible muestra «Requiere atención». El motor descarga el artefacto
oficial y comprueba su SHA-256; no depende de Homebrew ni winget. El agente
puede solicitarlo con `danil github install` y consultar su disponibilidad
con `danil github status`.

El `gh` gestionado consulta un intermediario local del motor. Recibe un permiso
de sesión del workspace y no la credencial externa de GitHub. El motor limita
las operaciones a los repositorios que permiten las instalaciones de la App; las
consultas y escrituras admitidas se revalidan en cada llamada. Las operaciones de
cuenta (`/user/*`, gists, llaves, administración de organizaciones, búsqueda
global) siguen bloqueadas. Una operación desconocida se rechaza.
El proceso nativo del agente conserva su acceso al equipo: esto no es un sandbox.

## Ventana y motor

La ventana implementa selección, retorno del navegador e instalación automática
de `gh`: si `githubCli` llega sin una copia compatible e instalable, la ventana
llama `install_gh` una vez sin preguntar (el motor hace lo mismo al ligar la
sesión). Solo un fallo se enseña, con «Reintentar».
La bóveda, la resolución del alcance en GitHub, el intermediario y el entorno de
agentes pertenecen al motor privado. `check_environment` comunica el inventario
opcional `githubCli`; `install_gh` es el comando existente. No se agrega un
comando ni se cambia el hash del contrato RPC1 congelado.

Esta interfaz necesita el portado correspondiente del motor. Para distribuir
la función completa se debe publicar ese motor y actualizar
`danil-engine.lock` con sus artefactos verificados. El lock anterior no
acredita aislamiento por workspace ni soporte del intermediario. Los PRs de
ventana y motor se revisan coordinadamente antes de una release.

`node tests/helpers/github-workspace-ui.mjs`, después de `pnpm build`, comprueba
el selector de cuentas, el resumen del acceso heredado, que no exista paso de
confirmación y la instalación automática de `gh` sobre el frontend
compilado con IPC simulado.
Es integración; no prueba el navegador nativo, login o permisos reales de GitHub.
