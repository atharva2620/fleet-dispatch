const ZONES = [
  { name: "Kothrud", south: 18.464, north: 18.5599, west: 73.766, east: 73.83 },
  { name: "Shivajinagar", south: 18.5201, north: 18.5599, west: 73.8301, east: 73.8999 },
  { name: "Baner", south: 18.5601, north: 18.613, west: 73.8301, east: 73.8999 },
  { name: "Hinjewadi", south: 18.5601, north: 18.613, west: 73.766, east: 73.83 },
  { name: "Kharadi", south: 18.5201, north: 18.613, west: 73.9001, east: 73.979 },
  { name: "Hadapsar", south: 18.464, north: 18.5199, west: 73.8301, east: 73.979 },
];

export function zoneName(lat: number, lng: number) {
  const match = ZONES.find((zone) => lat >= zone.south && lat <= zone.north && lng >= zone.west && lng <= zone.east);
  return match?.name ?? "Pune";
}

export function placeLabel(lat: number, lng: number) {
  return `${zoneName(lat, lng)} · ${lat.toFixed(4)}, ${lng.toFixed(4)}`;
}
