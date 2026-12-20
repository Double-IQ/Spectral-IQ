# SpectraIQ profiles

Place one JSON verification profile per application in this directory. The filename (without `.json`) is the profile ID exposed by the MCP tool. The first registered profile, `gaugeiq.json`, is a synchronised snapshot of GaugeIQ's maintained integration profile.

Profiles use the same format as `spectraiq.config.example.json`. Keep credentials out of profiles; use environment-backed application test accounts only if a future runner feature explicitly supports them.

The MCP server only runs profiles that are present in this directory (or the directory configured by `SPECTRAIQ_PROFILES_DIR`). It does not accept arbitrary URLs, file paths, shell commands, or JavaScript from tool callers.

For the GaugeIQ integration, copy the maintained profile from `Double-IQ/GaugeIQ/spectraiq/gaugeiq.config.json` into this directory as `gaugeiq.json` when deploying the MCP service. Keep that copy synchronised with the GaugeIQ repository.
