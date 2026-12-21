// Limits apply to a whole collection, including both arms and any prior attempts.
export type RunLimits = {
  maxAttempts?: number;
  maxTokens?: number;
};

export function checkGroups(rows: readonly { group: string }[]) {
  const groups = new Set(rows.map(row => row.group));
  if (new Set([...groups].map(group => group.toLowerCase())).size !== groups.size)
    throw Error("Use one consistent spelling for each group. Groups differing only in case are not separate.");
}

export function checkLimits({ maxAttempts, maxTokens }: RunLimits, planned: number, provider: boolean) {
  if (maxAttempts !== undefined && (!Number.isSafeInteger(maxAttempts) || planned > maxAttempts))
    throw Error(
      "Plan requires " + planned +
      " attempts. Select a smaller split or agree on a higher --max-attempts total.",
    );
  if (maxTokens !== undefined && (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || !provider))
    throw Error("--max-tokens requires positive limits and a trusted provider recorder.");
}
