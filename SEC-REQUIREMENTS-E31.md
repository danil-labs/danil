# Requisitos de seguridad obligatorios para E3.1 (compuerta SEC-3 / P0-4, danil-workspace PR #428)

1. La flota indexa catálogo, tickets y sesiones WebSocket estrictamente por (organization_id, machine_id).
   Nunca reutilices un WS abierto con ticket de org_A para despachar una tarea de org_B (el relay inyecta el
   organization_id del ticket en cada frame call: confused deputy). Misma machine_id en dos orgs = dos miembros,
   dos tickets, dos enlaces.
2. Para la org de la tarea usa el X-Danil-Session de su contexto desde /v1/identity/sessions/catalog (alta perezosa
   vía /v1/identity/contexts si falta), sin POST /v1/identity/organizations/select. SSO/MFA/suspensión/authz_ver los
   aplica identity en el servidor.
3. Tres pruebas negativas entre organizaciones:
   (a) la misma machine_id en org_A y org_B nunca comparte WS ni ticket;
   (b) org_B revocada/suspendida o sin contexto de sesión válido → unpin y falla cerrado;
   (c) pedir ticket de una máquina ajena a org_B falla cerrado.
4. Revisión independiente sobre el SHA final: front-architect, change-reviewer y security-reviewer; anota SHA y
   veredictos en el PR antes de pedir la Ola 5.

# Interfaz final de errores (de la tarea «Neon — VM apagada», commit 79162be en feat/vm-stopped-read-and-durable-send)

`packages/ui/src/lib/machine-status.ts`, reexportado por `@terminus/ui` y `@terminus/design`:

```ts
export type MachineFailureContext = { machineName?: string; wakes?: boolean; power?: string; otherOrg?: boolean; inactiveOrg?: boolean };
export function classifyMachineFailure(error: unknown, ctx?: MachineFailureContext): MachineFailureView | null;
export function machineFailureView(error: unknown, lang: "es" | "en", ctx?: MachineFailureContext): FormattedMachineFailure | null;
```

Mapeo: unknown_machine → org_mismatch / switch_org (retry si otherOrg: false); inactive_organization y machine_off por
org inactiva → org_mismatch / switch_org; machine_stopped / machine_off con wakes → stopped / wake (neutro);
machine_lost y machine_unreachable → unreachable / reconnect. Si el módulo aún no está en origin/dev, el adaptador
local debe tener exactamente esta firma para cambiarlo por el import al rebasar. Orden de fusión: primero el PR de
Neon, después E3.1.
