
import cabData from "../data/cabRates.json" with { type: "json" };

export function getCabRates() {
  return cabData.cabRates;
}
