# Replaying a lost confirmation in 45 seconds

| Time | On screen | Narration |
| --- | --- | --- |
| 0–7s | Open the failed ticket run. Select the agent's final response. | “I asked a support agent to create one ticket. It said it did. Here are the two rows it actually created.” |
| 7–17s | Click the first ticket. Expand the commit, lost confirmation, and retry. | “The first write committed. The agent never got the confirmation, so it retried. Both attempts created a ticket.” |
| 17–28s | Open the repair workspace and reveal the saved libfx proposal. | “A local coding model proposed this change. It sends the same operation ID with each attempt, including the first.” |
| 28–38s | Replay the candidate or open its completed run. Show the matching fault and both attempts. | “The repaired version experiences the same fault and still retries. This time the service returns the existing ticket.” |
| 38–45s | Show both row counts, six assertions and the CLI regression. | “The verifier checked PostgreSQL. One ticket, the right customer, and a response that matches the record. I can rerun this from the CLI.” |
