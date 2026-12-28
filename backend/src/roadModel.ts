import { weights } from "./roadWeights.js";

// Local tangent plane around Pune. Features are in kilometres.
export function features(lat: number, lng: number, toLat: number, toLng: number) {
  const x = (toLng - lng) * 105.5;
  const y = (toLat - lat) * 111.2;
  const r = Math.hypot(x, y);
  return [r, Math.abs(x), Math.abs(y), Math.abs(x+y), Math.abs(x-y)];
}

export function predictRoadKm(lat: number, lng: number, toLat: number, toLng: number) {
  const input = features(lat, lng, toLat, toLng);
  return Math.max(input[0], input.reduce((sum, value, i) => sum + value * weights[i], 0));
}
