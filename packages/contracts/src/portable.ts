// Screen decoded fields, so JSON escapes cannot conceal a credential.
export function checkCaseFields(fields: string[], allowEscapedNul = false) {
  for (const value of fields) {
    if ((!allowEscapedNul && value.includes("\0")) || Buffer.from(value).toString("utf8") !== value)
      throw Error("Use valid UTF-8 case data without NUL bytes.");
    if (
      /\bbearer\s+[\w.\/-]{12,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:api[_-]?key|password|secret|token)\s*[:=]\s*\S{8,}/i.test(
        value,
      )
    )
      throw Error("Possible credential in case data. Sanitize inputs before import.");
    checkForCredentials(value);
  }
}

// Reject likely credentials before embedding records in a portable file.
// This is a backstop. The host must still sanitize the input before execution.
export function checkForCredentials(data: string) {
  if (
    /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-[a-zA-Z0-9_-]{12})|authorization:\s*bearer\s+\S+|\bbearer\s+[\w.\/-]{12,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:api[_-]?key|password|secret|token)\s*=\s*["']?[\w./+-]{8,}/i.test(
      data,
    )
  )
    throw Error("Possible credential in reviewed data. Sanitize inputs before execution.");
}
