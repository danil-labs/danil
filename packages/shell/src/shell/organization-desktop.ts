/**
 * El selector de organización de Desk: `edgeFetch` de `lib/edge.ts` (Bearer en Rust,
 * lista cerrada de rutas, status del borde tal cual). El backoff, con el selector oculto,
 * y la `Idempotency-Key` los lleva `@terminus/computers` (`organizations.ts`).
 * Al iniciar o cerrar sesión (`danil-connect`) se vuelve a leer.
 */

import { createOrganizationSelection, type OrganizationSelection } from "../../../platform-client/src/organizations.ts";
import { cancelEdgeWrites, edgeFetch, ORGANIZATION_CHANGED } from "../../../platform-client/src/client";
import { edgeOrganizationSource } from "./organization-edge";
import { legacyOrganizationGate } from "./organization-session-gate";
import { refetchMachines } from "../../../features/machines/src/queries/store";

export function desktopOrganizations(): OrganizationSelection {
  const selection = createOrganizationSelection(
    // Una llamada por intento; la clave de cada `select` se repite en sus reintentos.
    edgeOrganizationSource(edgeFetch, cancelEdgeWrites),
    {
      onSelected: (organization, workspace) => {
        window.dispatchEvent(new CustomEvent(ORGANIZATION_CHANGED, { detail: { organization: organization.id, workspace } }));
        // Solo tras un cambio. El store ya viaja con la ventana (`app/main`): pedirlo perezoso no lo saca de ahí.
        void refetchMachines();
      },
    },
  );
  // Un `403 organization_selection_required` de cualquier ruta del borde abre el selector.
  // Cualquier otro rechazo (`license_required`, `workspace_forbidden`…) no es asunto del selector.
  legacyOrganizationGate(selection);
  return selection;
}
