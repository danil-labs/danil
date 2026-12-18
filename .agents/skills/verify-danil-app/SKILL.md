---
name: verify-danil-app
description: Procedimiento de verificación, QA funcional y revisión de contratos en el repositorio danil — cola remota de pnpm verify en Linux/Windows, reglas de concurrencia y recursos, laboratorio del motor con ventana real, contrato congelado del puente RPC1, compatibilidad de datos guardados y restricciones del área. Úsala antes de declarar que un cambio funciona, abrir un PR contra dev o revisar diffs en front, Rust o puente con el motor.
---

# Verificar cambios en `danil`

Comprueba el resultado observable y revisa el cambio contra los contratos del
repositorio antes de darlo por bueno o abrir PR contra `dev`.

## Referencias

- `AGENTS.md` y `apps/desktop/AGENTS.md`: reglas de trabajo, lo que no se cambia
  y criterios de prueba.
- `apps/desktop/src/AGENTS.md`, `apps/desktop/scripts/AGENTS.md` y
  `apps/desktop/tests/AGENTS.md`: guías por área.
- `apps/desktop/docs/development.md`: builds, cola remota y laboratorio del motor.
- `apps/desktop/docs/guards.md`: contratos estáticos que sostiene la cadena.
- `apps/desktop/docs/engine-client.md`: frontera con `danil-engine` y contrato
  RPC1 congelado.
- `apps/desktop/docs/visual-system.md` y `apps/desktop/docs/localization.md`:
  tokens de tema y catálogo de textos.

## Cadena de verificación (`pnpm verify`)

Si el commit ya tiene una cadena completa en verde en la misma plataforma, no la
repitas: cita ese resultado y dedica el tiempo a los recorridos. Una corrida
nueva solo hace falta si cambió el commit.

### Cola remota en Linux (`vm-verify`)

En Linux, corre la cadena completa en la cola remota: un mensaje a la tarea no
corta la corrida y la máquina local queda libre. Lanza y consulta; no te quedes
esperando:

```bash
pnpm verify --remote --detach          # encola y devuelve el id de la corrida
pnpm verify --remote --attach <id>     # log entero y exit real; repítelo si se corta
pnpm verify --remote --status          # qué hay en cola y corriendo
```

(Para validar Windows existe `pnpm verify --remote --windows`; para probar
cambios sin commit, `--wip`; para un commit puntual, `--commit <sha>`.)

La corrida remota lleva un commit, no el árbol de trabajo (salvo `--wip`), y
cuenta únicamente como verificación de la plataforma donde corrió (Linux por
defecto), nunca de macOS ni de Windows.

### Corrida local, límites y recursos

- Corre `pnpm verify` en local (en primer plano, bajo 10 minutos) solo si el
  comando indica que no hay acceso a la cola remota. Un mensaje a la tarea corta
  esa corrida local: no pidas a nadie que deje de escribir; pasa a la VM.
- **`--quick` nunca cuenta como veredicto** ni como gate de merge.
- **`--no-cargo` no comprueba Rust.** Si el cambio toca Rust, la cadena completa
  sin `--no-cargo` es obligatoria en esa plataforma.
- **Una línea `SKIPPED` no es verde**: indica una comprobación pendiente.
  Reporta qué corrió, qué se omitió y su motivo.
- **Máquina compartida**: no lances cadenas ni compilaciones completas en
  paralelo con otras tareas; saturan la CPU y cortan los turnos del resto.
- **Candados**: si la cadena avisa que otra corrida está activa en la máquina,
  espera turno y nunca borres su candado.
- **Fallos en paralelo**: la cadena corre pasos en paralelo y corta en el primer
  fallo (conserva su salida). Un fallo que solo aparece en paralelo se reintenta
  con `VERIFY_JOBS=1` y se reporta como prueba inestable, no como pasa.
- **Memoria del enlazador**: cuando el enlazador agote la memoria, usa
  `CARGO_BUILD_JOBS=2`. Comprueba que una ventana abierta no retenga el
  ejecutable que se va a enlazar.
- **Línea base**: compara cualquier fallo contra `origin/dev` antes de
  atribuirlo al cambio.

## QA funcional en ventana real y laboratorio del motor

La cadena `pnpm verify` no demuestra el resultado visual ni la apertura nativa:
registra ambas comprobaciones por separado. Afirma que la app abre únicamente si
abriste esa build; una plataforma no verifica otra.

1. Construye la ventana de la rama con `pnpm window:build` (con
   `CARGO_BUILD_JOBS=2` si la máquina tiene poca memoria).
2. Ábrela contra el laboratorio del motor con `pnpm engine:start` (si falta el
   binario fijado en `apps/desktop/danil-engine.lock`, descárgalo antes con
   `pnpm engine:download`).
3. El laboratorio usa datos desechables (`.engine/lab/`) y la identidad
   `ai.danil.desktop.dev`; **nunca uses los datos de una Danil instalada**.
4. Lleva el recorrido hasta el efecto observable en pantalla o disco. Según el
   cambio, incluye escenarios de complejidad media o alta: tareas simultáneas,
   turnos vivos, fallos de cuenta, historia larga o reinicio del motor. Usa un
   agente simulado cuando el proveedor real no es la pieza bajo prueba.
5. Conserva evidencia reproducible: guion o comando, commit, plataforma,
   resultado y salida revisable (`engine.log`, `window.err` o capturas). Cada
   defecto reporta pasos, resultado esperado, resultado observado y evidencia.
6. El montaje de `dist/` en jsdom con IPC simulado se reporta como integración,
   no como verificación nativa. Una fixture, cuenta o plataforma ausente deja
   cobertura pendiente y se declara explícitamente.

## Revisión de contratos y restricciones del área

Prioriza defectos que pierden datos o fallan sin aviso y aplica mínimo
privilegio, autoridad única, errores explícitos, recursos acotados y evolución
compatible de formatos:

1. **Contrato RPC1 congelado**: todo comando o evento usado por el front debe
   existir en `apps/desktop/src-tauri/crates/engine-protocol/commands.json`
   (congelado, byte-exacto con LF; no se edita en cambios de front). Los nombres
   en `invoke()` y `listen()` permanecen literales para los guardas. Si un
   cambio requiere un comando o evento nuevo, queda fuera de alcance del PR y se
   declara como dependencia del motor.
2. **Autoridad única del motor**: `danil-engine` es la autoridad del dominio; la
   ventana no duplica cálculos del motor ni asigna significados distintos a un
   campo o estado según el recorrido.
3. **Compatibilidad de datos guardados**: claves, campos, identificadores y
   valores predeterminados persistidos en la ventana deben seguir siendo
   compatibles con versiones anteriores; un renombrado interno no cambia nombres
   serializados.
4. **Identidad, visor de artefactos y permisos**: no cambies la identidad
   instalada (`apps/desktop/src-tauri/tauri.conf.json`), la política de
   contenido del visor de artefactos
   (`packages/features/artifacts/src/model/sandbox.ts`, guardas `artifact` y
   `csp`) ni los permisos de Tauri sin sus guardas y revisión explícita.
5. **Errores dentro de diálogos**: los errores de un diálogo se muestran dentro
   del propio modal; el aviso general de la pantalla queda detrás del modal.
6. **Portapapeles**: toda copia usa `copyText` de `packages/host/src/clipboard.ts`.
7. **Tokens y catálogo de textos**: colores únicamente desde `@theme` en
   `packages/ui/src/styles/global.css`, controles compartidos de
   `packages/ui/src/`, texto visible desde `apps/desktop/src/locales/` vía `t()`
   en `es` y `en`, y módulos documentados.
8. **Supuestos de plataforma**: revisa código condicionado por SO, rutas, plazos
   de procesos, consolas, candados y reemplazo de ejecutables en uso.
9. **Política de pruebas** (`apps/desktop/AGENTS.md` § Testing): las pruebas
   protegen comportamiento real de código de producción, no texto del código ni
   orden incidental de llamadas; las restricciones estáticas pertenecen a los
   guardas.

## Entrega

- Trabaja desde `origin/dev` en una rama propia con commits firmados
  (`git commit -s`, Conventional Commits); push y PR contra `dev` solo por
  encargo.
- Abre con el veredicto (`funciona` / `válido`, `funciona con límites` / `válido
  con cambios`, o `falla` / `inválido`).
- Ordena hallazgos por impacto y visibilidad del fallo: archivo y línea,
  consecuencia, contrato incumplido y corrección mínima.
- Reporta commit, plataforma, comprobaciones corridas, evidencia y todo lo que
  quedó sin revisar o pendiente.
