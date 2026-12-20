import { cli } from "./index";

// Preserve the caller's cwd for config discovery and local experiment records.
// This entry point resolves skills, the guide and fixtures from source.
void cli(process.argv.slice(2), true);
