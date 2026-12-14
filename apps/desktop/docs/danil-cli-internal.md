# CLI de Danil: notas internas

Lo público está en [danil-cli.md](danil-cli.md). Aquí queda lo que sólo importa
a quien mantiene el cliente y el motor: identidades, forwarding y verificación.

## Compatibilidad e integración del motor

La ventana usa el binario `danil-desktop` (`productName: "Danil"`,
`identifier: "ai.danil.desktop"` en `src-tauri/tauri.conf.json`), con llavero,
`engine.json`, candados, pubkey y updater propios. Su forwarding hacia
`danil-engine` es un mecanismo interno de distribución: los únicos comandos
operativos anunciados son `danil` y `dn`.

El binario del motor (`danil-engine`) permanece en su directorio privado. Los
instaladores del host dejan `danil` y `dn` en `~/.local/bin` y usan
`danil machines connect` y `danil machines status`. Con una instalación en una
ruta personalizada, pasa `--data` con la carpeta de datos que muestra el
instalador. Este helper no selecciona perfiles de `engine.json`.

Los paquetes internos del monorepo usan el scope `@danil/`. Los alias de
compatibilidad de lectura que siguen activos (enlaces de tareas, directivas de
visuales, claves de almacenamiento y protocolos) viven centralizados en
`packages/ui/src/lib/legacyCompat.ts`.

La autoridad del contexto pertenece al motor y a la CLI, no al launcher. El
alcance autorizado usa exclusivamente `DANIL_CONNECTION`, `DANIL_WORKSPACE`,
`DANIL_FOLDER`, `DANIL_TASK`, `DANIL_PROFILE`, `DANIL_CLI` y
`DANIL_CREDENTIAL`. Las variables de entorno heredadas del nombre anterior se
rechazan explícitamente, incluso al combinarlas con banderas, para impedir que
una tarea pierda su caller y se ejecute como persona. Una carpeta vacía es
distinta de una variable ausente. El entorno de los procesos nuevos filtra
también las variables heredadas.

## Evidencia y límites

Las pruebas del instalador (`tests/unit/cli-path.test.mjs` y
`tests/unit/cli-forward.test.mjs`) usan directorios temporales y ejecutan su
código real; `cli-forward` contrasta los comandos raíz contra el motor fijado en
`danil-engine.lock` y su SHA-256. `pnpm verify` incluye ambas pruebas;
`--no-cargo` omite la parte de Rust.

Los nombres de Windows se comprueban también desde Linux, pero cmd, PowerShell y
Git Bash requieren ejecución nativa. Actualización instalada, firma y reemplazo
de ejecutables en uso requieren recorrido nativo en cada plataforma y no se
deducen de guards ni de pruebas con IPC simulado.

`COMMANDS` en `src-tauri/src/cli.rs` mantiene la lista de comandos que el
ejecutable de la ventana reenvía al motor sin abrir la interfaz gráfica.
