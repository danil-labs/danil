# GitHub de la persona

La persona conecta GitHub una vez con la GitHub App de Danil. La conexión vive en
el servicio `credentials` (contrato `platform/credentials-v1`) detrás del borde,
no en un workspace. El alcance lo dan las instalaciones de la App en GitHub:
Danil no elige áreas ni repositorios. Para ampliarlo o reducirlo se cambia la
instalación en GitHub.

## Rutas

| Ruta | Respuesta |
|---|---|
| `GET /v1/credentials/github` | `{connected, status, login, avatar, version, install_url}` (plano) |
| `POST /v1/credentials/github/authorize` (`{return_to?}`) | `{url, expires_at}` |
| `GET /v1/credentials/github/installations` | `{installations: [{key, installation_id, account, repository_selection, html_url}], install_url}` |
| `DELETE /v1/credentials/github` | `{ok: true}` |
| `GET /v1/credentials/github/accounts` | `{accounts: [{credential_id, login, avatar_data_url, status, is_default, app_kind}], github_user_connections}` |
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
`github_account_authorize`, `github_account_installations` y
`github_account_disconnect`, que devuelven ese mismo JSON. El cliente y sus
lectores están en `packages/platform-client/src/github.ts`.

## Conectar

1. Abre Configuración → Control git → GitHub y conecta la cuenta.
2. El selector oficial de GitHub permite instalar o configurar la App en una
   cuenta personal u organización, aunque existan instalaciones previas.
3. Al volver a Danil, la tarjeta lista dónde está instalada la App.

## La tarjeta

Con sesión de Danil, la tarjeta de GitHub es la de la cuenta y refleja GitHub.
La fila de la cuenta tiene un menú «Más acciones de GitHub» con «Comprobar
conexión» y «Desconectar». «Desconectar» es la única baja: revoca los tokens y
no desinstala la App en GitHub. No hay quitar ni volver a poner una máquina.
«Organizaciones» lista las cuentas y organizaciones donde está instalada la App
(`github_account_installations`): cada una dice «Todos» o «Algunos repos», y
«Cambiar» abre esa instalación en GitHub (`html_url`, o `install_url` si no
llega). «Añadir» abre `install_url`. Al conectar sin ninguna instalación se abre
`install_url` una vez. Al volver el foco a la ventana se vuelven a pedir las
instalaciones. Con una conexión local y la cuenta vacía, la tarjeta ofrece
«Conectar con tu cuenta».

Con el pool (`GET /v1/credentials/github/accounts`), «Cuentas de la
organización» lista cada cuenta con «Predeterminada» o «Reconectar» y un menú
con «Hacer predeterminada» y «Desconectar»; «Conectar otra cuenta» abre GitHub y
espera a que aparezca una cuenta nueva. «Cuenta de GitHub» elige la del
workspace activo: «Predeterminada (@login)», una cuenta o «Ninguna». Las
instalaciones y «Agregar organización» solo se muestran si la cuenta es de la
GitHub App legada (`app_kind: "github_app"`); con `oauth_app` ni se piden. Un
borde o una ventana que aún no sirven el pool dejan la fila única de antes.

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
