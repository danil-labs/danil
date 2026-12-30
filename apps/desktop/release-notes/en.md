Danil 0.3.11 updates the engine to prevent long Danil Credits responses from being cut short and ensures tool executions close cleanly with their command output.

- **Long Danil Credits replies finish without timing out.** Responses that take longer than two minutes while streaming keep going cleanly instead of cutting off mid-reply.
- **Tool executions close with their full output.** Commands and tools in OpenCode and ACP agents now finish cleanly and always display their output.
