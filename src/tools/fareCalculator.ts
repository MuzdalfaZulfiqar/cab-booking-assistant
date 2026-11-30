import { getCabRates } from "./cabRates.js";

export type FareCalculationResult = {
  cabType: string;
  distance: number;
  baseFare: number;
  perKmRate: number;
  totalFare: number;
};
export function calculateFare(
  distance: number,
  cabType: string,
  perKmRateOverride?: number
): FareCalculationResult {
  if (!Number.isFinite(distance) || distance < 0) {
    throw new Error("Invalid trip distance");
  }

  const cab = getCabRates().find(
    (rate) => rate.type.toLowerCase() === cabType.trim().toLowerCase()
  );

  if (!cab) {
    throw new Error(`Cab type "${cabType}" was not found`);
  }

  if (
    perKmRateOverride !== undefined &&
    (!Number.isFinite(perKmRateOverride) || perKmRateOverride < 0)
  ) {
    throw new Error("Invalid per-kilometer rate");
  }

  const perKmRate = perKmRateOverride ?? cab.perKmRate;

  const totalFare = cab.baseFare + distance * perKmRate;

  return {
    cabType: cab.type,
    distance,
    baseFare: cab.baseFare,
    perKmRate,
    totalFare,
  };
}