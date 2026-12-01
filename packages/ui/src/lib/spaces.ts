export type Space = {
  id: string;
  /** `null` es el nombre por omisión del catálogo. */
  name: string | null;
  /** Las agregadas, en el orden del riel. Ninguna manda sobre las demás. */
  folders: string[];
  created_at: number;
  updated_at: number;
  /** De la cuenta de Danil: el mismo id en todas las máquinas del workspace. */
  account?: boolean;
};

export type SpaceRef = { id: string; name: string | null; deleted?: boolean };
