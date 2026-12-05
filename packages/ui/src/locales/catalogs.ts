/**
 * Mete en el motor los catálogos que viajan dentro del binario, **una lengua a la vez**.
 *
 * **Está separado de `lib/i18n.ts` para que el motor se pueda cargar desde
 * Node**, y eso no es una preferencia de estilo: media verificación de este repo
 * son pruebas que corren con `node --test` sobre los archivos de `lib/`, sin
 * bundler. `import.meta.glob` es de Vite y en Node no existe, así que con el
 * glob dentro del motor cualquier módulo que llamara a `t()` —`steps.ts`,
 * `usage.ts`, `history.ts`, `limits.ts`, `format.ts`— arrastraba el motor y
 * **reventaba la prueba con `ERR_MODULE_NOT_FOUND`**. Pasó con
 * `tests/unit/models.test.ts` y con `tests/unit/turn-status.test.ts`.
 *
 * El glob se queda —no imports uno a uno— por lo de siempre: con imports
 * explícitos, un archivo de catálogo que nadie importara quedaría fuera del
 * bundle mientras `scripts/guards/locales.mjs`, que lee el disco, lo daría por bueno.
 *
 * **Los manifiestos entran ya; las frases, por lengua.** El selector y `resolver`
 * necesitan saber qué lenguas hay antes del primer pintado, pero pintar solo
 * necesita la lengua activa (y `es`, el respaldo, si la activa es parcial).
 * Las frases de cada lengua son un trozo aparte (`locale-<código>` en
 * `vite.config.ts`) y **este módulo espera la de la lengua activa con un `await`
 * de nivel superior**: quien lo importa —`app/main.tsx`, `window-session`, las
 * páginas de la web— no se evalúa hasta tenerla, así que `t()` nunca pinta la
 * clave en el arranque. Cambiar de lengua espera su trozo antes de repintar
 * (`elegirLengua`, `aplicarLenguaDeWorkspace`). **Es el único `await` de nivel
 * superior de las frases**: no importa nada más que el motor, así que no entra
 * en ningún ciclo; los módulos de frases perezosos son síncronos.
 *
 * **Se importa antes que nada en `app/main.tsx`.** Un `t()` llamado antes de
 * esto devuelve la clave, y lo que lo caza es `scripts/guards/mount-frontend.mjs`, que monta el
 * árbol de verdad y busca los rótulos en español.
 */
import { definirCargadorDeLengua, lengua, refreshLanguage, registrarCatalogo, sumarFrases, type Manifiesto, type Plural } from "../lib/i18n.ts";

type Frases = Record<string, string | Plural>;
/** Ruta de un JSON de `src/locales/<código>/` → su carga perezosa. */
type FuenteDeFrases = Record<string, () => Promise<unknown>>;

const MANIFIESTOS = import.meta.glob("../../../../apps/desktop/src/locales/*/manifiesto.json", {
  eager: true,
  import: "default",
}) as Record<string, Manifiesto>;

// Las del arranque, por lengua: lo que pinta la puerta de sesión, también `web.json`. Fuera quedan las de la
// app (`APP`, abajo) y las de los módulos de frases que solo piden trozos perezosos —`danil.json`, `work.json`,
// `settings.handler.json`, `cli.json`, `chat.notice.json`, `chat.failure.json`, `chat.session_model.json` y
// `chat.handover.confirm.json` (`danilPhrases.ts`, `workPhrases.ts`, `handlerPhrases.ts`, `failurePhrases.ts`,
// `handoverPhrases.ts`)—: esos son síncronos y traen todas las lenguas. Las mismas listas, por nombre de
// archivo, están en `localeChunk` (`vite.config.ts`).
const ARRANQUE = import.meta.glob(["../../../../apps/desktop/src/locales/*/*.json", "!../../../../apps/desktop/src/locales/*/manifiesto.json", "!../../../../apps/desktop/src/locales/*/danil.json", "!../../../../apps/desktop/src/locales/*/work.json", "!../../../../apps/desktop/src/locales/*/settings.json", "!../../../../apps/desktop/src/locales/*/settings.*.json", "!../../../../apps/desktop/src/locales/*/onboarding.json", "!../../../../apps/desktop/src/locales/*/onboarding.ai.*.json", "!../../../../apps/desktop/src/locales/*/setup.json", "!../../../../apps/desktop/src/locales/*/workspaces.consent.free_models.json", "!../../../../apps/desktop/src/locales/*/cli.json", "!../../../../apps/desktop/src/locales/*/chat.notice.json", "!../../../../apps/desktop/src/locales/*/chat.failure.json", "!../../../../apps/desktop/src/locales/*/chat.session_model.json", "!../../../../apps/desktop/src/locales/*/chat.handover.confirm.json"], {
  import: "default",
}) as FuenteDeFrases;

/**
 * Las de la app montada —ajustes y alta: `settings*.json` salvo `settings.handler.json`, `onboarding*.json`,
 * `setup.json` y `workspaces.consent.free_models.json`—, por lengua (`locale-app-<código>`). La puerta de
 * sesión no las pinta: no las espera. Las espera quien monta la app, con `loadAppPhrases`.
 */
const APP = import.meta.glob(["../../../../apps/desktop/src/locales/*/settings.json", "../../../../apps/desktop/src/locales/*/settings.*.json", "!../../../../apps/desktop/src/locales/*/settings.handler.json", "../../../../apps/desktop/src/locales/*/onboarding.json", "../../../../apps/desktop/src/locales/*/onboarding.ai.*.json", "../../../../apps/desktop/src/locales/*/setup.json", "../../../../apps/desktop/src/locales/*/workspaces.consent.free_models.json"], {
  import: "default",
}) as FuenteDeFrases;

const codigoDe = (ruta: string) => /\/locales\/([^/]+)\/[^/]+\.json$/.exec(ruta)?.[1] ?? null;

for (const [ruta, manifiesto] of Object.entries(MANIFIESTOS)) {
  const codigo = codigoDe(ruta);
  if (!codigo || manifiesto.codigo !== codigo) throw new Error(`src/locales/${codigo}/manifiesto.json no es de «${codigo}»`);
  // Sin frases todavía: entran con `asegurarLengua`, y `sumarFrases` las añade sin pisar las de otro trozo.
  registrarCatalogo(manifiesto, {});
}

/**
 * Las frases de un glob ansioso (`<x>Phrases.ts`), agrupadas por lengua: un `sumarFrases` por
 * lengua con todos sus archivos, no uno por archivo.
 */
export function sumarPorLengua(frases: Record<string, unknown>) {
  const porLengua = new Map<string, Frases[]>();
  for (const [ruta, parte] of Object.entries(frases)) {
    const codigo = codigoDe(ruta);
    if (codigo) porLengua.set(codigo, [...(porLengua.get(codigo) ?? []), parte as Frases]);
  }
  for (const [codigo, partes] of porLengua) sumarFrases(codigo, ...partes);
}

/**
 * Cuáles viajan dentro del binario.
 *
 * La necesita `lenguas/packs.ts` para no dejar que un paquete de disco pise
 * una de estas: `es` es el respaldo de todo, y reemplazarlo desde una carpeta
 * dejaría la app sin la cascada que impide los huecos.
 *
 * **Sale del glob y no de una lista escrita**, por lo mismo que el glob existe:
 * una lista a mano se queda corta el día que se añada una lengua empotrada, y
 * quedarse corta aquí es dejar entrar un paquete que la pisa. Y sale de aquí y
 * no de preguntarle al motor qué tiene registrado, que es lo natural y lo
 * equivocado: en cuanto entra el primer paquete, el motor contesta que también
 * está registrado, y a la segunda lectura de la lista su propia lengua se
 * rechazaría por «empotrada».
 */
export const EMPOTRADAS: ReadonlySet<string> = new Set(Object.values(MANIFIESTOS).map((m) => m.codigo));

/** `es` es la fuente y `en` el puente: las dos están completas (`scripts/guards/locales.mjs`). */
const COMPLETAS = new Set(["es", "en"]);
/** Lo que hace falta para pintar `codigo`: la lengua y, si no está completa, el respaldo. */
const necesarias = (codigo: string) => (COMPLETAS.has(codigo) ? [codigo] : [codigo, "es"]);

const fuentes: FuenteDeFrases[] = [ARRANQUE];
/** `<fuente>:<código>` ya dentro del motor. */
const listas = new Set<string>();
const enCurso = new Map<string, Promise<void>>();

function cargar(indice: number, codigo: string): Promise<void> | null {
  const llave = `${indice}:${codigo}`;
  if (listas.has(llave)) return null;
  const pendiente = enCurso.get(llave);
  if (pendiente) return pendiente;
  const cargas = Object.entries(fuentes[indice]).filter(([ruta]) => codigoDe(ruta) === codigo).map(([, leer]) => leer());
  if (!cargas.length) {
    listas.add(llave);
    return null;
  }
  const carga = Promise.all(cargas).then((partes) => {
    // Un solo `sumarFrases` por trozo: una revisión, no una por archivo.
    sumarFrases(codigo, ...(partes as Frases[]));
    listas.add(llave);
  }).finally(() => enCurso.delete(llave));
  enCurso.set(llave, carga);
  return carga;
}

/**
 * Las frases que faltan para pintar `codigo`, de todas las fuentes registradas. `null` si ya están
 * todas: quien cambia de lengua lo hace en el mismo turno y no repinta dos veces.
 */
export function asegurarLengua(codigo: string): Promise<void> | null {
  const pendientes = necesarias(codigo).flatMap((c) => fuentes.map((_, i) => cargar(i, c))).filter((p): p is Promise<void> => p !== null);
  return pendientes.length ? Promise.all(pendientes).then(() => undefined) : null;
}

/** El respaldo (`es`) entero, para quien compara contra él: las claves que conoce la app (`packs.ts`). */
export function asegurarRespaldo(): Promise<void> {
  return asegurarLengua("es") ?? Promise.resolve();
}

/** La última lengua pedida: un cambio en curso cuando la app se monta también necesita las frases de la app. */
let pedida: string | null = null;

/**
 * Las frases de la app (`APP`) de la lengua que se pinta y de la que se esté pidiendo, antes de montar la
 * app. Desde aquí `APP` es una fuente más: cambiar de lengua la trae junto al arranque (`asegurarLengua`).
 * Si el trozo no llega, la app monta igual: sin él se verían claves, y sin montar no se vería nada.
 */
export function loadAppPhrases(): Promise<void> {
  if (!fuentes.includes(APP)) fuentes.push(APP);
  const cargas = [...new Set([lengua(), pedida ?? lengua()])].map(asegurarLengua).filter((p): p is Promise<void> => p !== null);
  return Promise.all(cargas).then(
    () => undefined,
    (error) => console.warn("[lenguas] no llegaron las frases de la app", error),
  );
}

definirCargadorDeLengua((codigo) => {
  pedida = codigo;
  return asegurarLengua(codigo);
});
// El motor resolvió su lengua antes de que hubiera catálogos (cae a `es`): ahora se resuelve la que
// toca —lo último pintado, o la del sistema— y se espera su trozo antes de dejar evaluar a quien importa esto.
await refreshLanguage();

