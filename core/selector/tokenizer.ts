export function estimateTokens(input: string): number {
  if (!input) {
    return 0;
  }

  // Coarse estimate for planning and budget checks.
  return Math.ceil(input.length / 4);
}

export function estimateTokensForObject(value: unknown): number {
  return estimateTokens(JSON.stringify(value));
}
