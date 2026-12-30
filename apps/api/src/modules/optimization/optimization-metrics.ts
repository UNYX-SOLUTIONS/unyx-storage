export interface SavingMetrics {
  compressionPercent: number;
  beneficial: boolean;
}

export function roundPercent(value: number): number {
  return Math.round(value * 100) / 100;
}

export function calculateSavingMetrics(
  originalBytes: number,
  optimizedBytes: number,
  minSavingPercent: number,
): SavingMetrics {
  if (originalBytes <= 0) {
    return { compressionPercent: 0, beneficial: false };
  }

  const rawPercent = ((originalBytes - optimizedBytes) / originalBytes) * 100;
  const compressionPercent = roundPercent(rawPercent);
  const beneficial =
    optimizedBytes < originalBytes && rawPercent >= minSavingPercent;

  return { compressionPercent, beneficial };
}

export function calculateCompressionPercent(
  originalBytes: number,
  storedBytes: number,
): number | null {
  if (originalBytes <= 0) {
    return null;
  }
  return roundPercent(((originalBytes - storedBytes) / originalBytes) * 100);
}
