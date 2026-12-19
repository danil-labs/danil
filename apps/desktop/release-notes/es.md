Danil 0.3.8 actualiza el motor local para reducir el consumo de memoria y proteger las tareas en segundo plano, mejora la instalación limpia en Windows y corrige la conexión de plugins en Configuración.

- **Motor local más ligero y estable (`0.3.1`).** Reduce el crecimiento sostenido de memoria en sesiones largas y entrega nuevos mensajes sin interrumpir procesos activos en segundo plano.
- **Instalación limpia bajo `Danil` en Windows.** Las instalaciones nuevas usan `%LOCALAPPDATA%\Danil` y quienes actualizan desde versiones anteriores migran automáticamente sus sesiones, llavero y arranque sin perder datos (con respaldo automático si algo falla).
- **Plugins en Configuración.** Conecta integraciones desde su flujo de autorización (OAuth) directamente en Configuración › Plugins, sin pedir llaves manuales innecesarias.
- **Actualizaciones y descargas simplificadas.** Publica instaladores con nombres limpios de `Danil` en Windows y Linux.
