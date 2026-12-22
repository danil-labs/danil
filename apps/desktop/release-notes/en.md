Danil 0.3.9 restores the Free AI Router with live model discovery, queries each connected account's actual available models, hardens Browser security and controls, and automatically resumes quota-limited tasks.

- **Dynamic Free AI Router and live account models.** Available models for every connected provider and the Free AI Router now come directly from each live catalog (with a clearly marked cached fallback if unavailable), preventing breakage when upstream models rotate.
- **Safer, lighter Browser.** Isolates browser automation behind an authenticated proxy without exposed debugging ports, shows when an agent is using the browser with takeover and sensitive-domain approvals, and pauses live streaming when hidden to save memory and CPU.
- **Automatic quota recovery.** When an account hits a rate limit, the engine automatically switches to another connected account for that provider with available quota or schedules resumption at reset time.
- **Verified session upgrades.** Automatically verifies OS keyring session preservation and migration across upgrades on Windows and Linux.
