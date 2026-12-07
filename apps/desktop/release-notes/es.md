Danil 0.3.6 activa permisos automáticos por defecto en tareas nuevas, permite registrar proyectos desde tareas y acelera el arranque.

- **Permisos automáticos por defecto.** Las tareas nuevas arrancan en modo automático sin pasos extra de confirmación. Los paneles divididos y la vista móvil respetan el modo efectivo de cada tarea.
- **Registro de proyectos desde tareas.** Las tareas en modo automático pueden registrar proyectos en tu workspace con `danil project add`, respetando límites estrictos de workspace y rutas.
- **Arranque más rápido y menos peticiones.** Danil carga solo la organización activa, conserva lecturas de créditos y workspaces en caché y pinta el catálogo de agentes al instante.
- **Motor empaquetado actualizado.** Incluye la última versión del motor local (`seldon-runtime`, `danil` y `kn`) con mejor manejo de carpetas temporales en macOS y propagación de `KN_HOME` en procesos de tareas aisladas.
