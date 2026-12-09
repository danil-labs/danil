/**
 * Por qué contexto viaja un agregado: el de la organización cuyo catálogo lista el workspace, no el de la
 * organización que se está viendo (riel de Desk, 2026-12-09: TechWeek y Maayataan se agregaron desde el
 * contexto de otra organización, el borde contestó 422 y el agregado se perdió). Si ningún catálogo con sesión
 * lo lista (un Free recién creado que aún no llega), `null`: quien llama usa el contexto que pidió.
 */
type Group = { context_id: string; person: string | null; offline?: boolean; empty_reason?: unknown; available: readonly { id: string }[] | null };

export function addRoute(rows: readonly Group[], asked: string, id: string): string | null {
  const askedGroup = rows.find((g) => g.context_id === asked);
  if (askedGroup && !askedGroup.offline && askedGroup.available?.some((w) => w.id === id)) return asked;
  const samePerson = (g: Group) => !askedGroup?.person || !g.person || g.person === askedGroup.person;
  return rows.find((g) => !g.offline && !g.empty_reason && samePerson(g) && g.available?.some((w) => w.id === id))?.context_id ?? null;
}
