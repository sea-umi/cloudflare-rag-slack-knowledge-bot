const sensitivePatterns: Array<[RegExp, string]> = [
  [/\b(?:xox[baprs]-|sk-|AIza)[A-Za-z0-9_-]{12,}\b/g, '[MASKED_API_KEY]'],
  [/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[MASKED_EMAIL]'],
  [/(?:\+?81[-\s]?)?0\d{1,4}[-\s]?\d{1,4}[-\s]?\d{3,4}/g, '[MASKED_PHONE]'],
  [/(?<!\d)\d{13,19}(?!\d)/g, '[MASKED_NUMBER]'],
];

export function maskSensitiveText(text: string): string {
  return sensitivePatterns.reduce((result, [pattern, replacement]) => {
    return result.replace(pattern, replacement);
  }, text);
}
