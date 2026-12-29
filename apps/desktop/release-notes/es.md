Danil 0.3.10 arregla las tareas de Codex con servidores MCP y cuida los mensajes en cola.

- **Codex vuelve a trabajar con tus servidores MCP.** Con las versiones recientes de Codex, una tarea con servidores MCP se cerraba antes de empezar. Ahora arranca con normalidad.
- **Los fallos de Codex dicen por qué.** Si Codex no puede arrancar, la tarea muestra el motivo en lugar de un error genérico.
- **La cola no pierde mensajes.** Lo que queda en espera mientras una tarea trabaja se conserva, aunque la tengas abierta en más de un lugar.
- **Mensajes a una tarea ocupada.** Escribir mientras el agente trabaja es más fiable: el mensaje llega al turno en curso o espera su lugar.
