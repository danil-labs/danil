Danil 0.3.10 fixes Codex tasks that use MCP servers and protects queued messages.

- **Codex works with your MCP servers again.** With recent Codex versions, a task with MCP servers closed before it could start. It now starts normally.
- **Codex failures say why.** If Codex cannot start, the task shows the reason instead of a generic error.
- **The queue keeps your messages.** Messages waiting while a task works are kept, even when the task is open in more than one place.
- **Messages to a busy task.** Writing while the agent works is more reliable: the message reaches the current turn or waits for its place.
