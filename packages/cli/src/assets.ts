// Replaced by esbuild only in the distributed executable. In the source
// checkout load the same assets directly so edits need no rebuild.
declare const __AGENT_LAB_ASSETS__: Readonly<Record<string, string>>;
export const embedded = typeof __AGENT_LAB_ASSETS__ === "undefined" ? undefined : __AGENT_LAB_ASSETS__;
