const ZONES = [
  { name: "Kothrud", south: 18.464, north: 18.5599, west: 73.766, east: 73.83 },
  { name: "Shivajinagar", south: 18.5201, north: 18.5599, west: 73.8301, east: 73.8999 },
  { name: "Baner", south: 18.5601, north: 18.613, west: 73.8301, east: 73.8999 },
  { name: "Hinjewadi", south: 18.5601, north: 18.613, west: 73.766, east: 73.83 },
  { name: "Kharadi", south: 18.5201, north: 18.613, west: 73.9001, east: 73.979 },
  { name: "Hadapsar", south: 18.464, north: 18.5199, west: 73.8301, east: 73.979 },
];

const LANDMARKS: { name: string; lat: number; lng: number }[] = [
  { name: "FC Road, Shivajinagar", lat: 18.5204, lng: 73.8567 },
  { name: "JM Road, Shivajinagar", lat: 18.5300, lng: 73.8500 },
  { name: "Goodluck Chowk, Deccan", lat: 18.5167, lng: 73.8415 },
  { name: "Kothrud Depot", lat: 18.5074, lng: 73.8077 },
  { name: "Baner High Street", lat: 18.5590, lng: 73.7868 },
  { name: "Hinjewadi Phase 1 gate", lat: 18.5912, lng: 73.7389 },
  { name: "EON IT Park, Kharadi", lat: 18.5515, lng: 73.9476 },
  { name: "Magarpatta City, Hadapsar", lat: 18.5158, lng: 73.9272 },
  { name: "Amanora Mall, Hadapsar", lat: 18.5186, lng: 73.9345 },
  { name: "Pune Station", lat: 18.5286, lng: 73.8743 },
];

export function zoneName(lat: number, lng: number) {
  const match = ZONES.find((zone) => lat >= zone.south && lat <= zone.north && lng >= zone.west && lng <= zone.east);
  return match?.name ?? "Pune";
}

export function placeLabel(lat: number, lng: number) {
  const near = LANDMARKS.find((place) => Math.abs(place.lat - lat) < 0.004 && Math.abs(place.lng - lng) < 0.004);
  if (near) return near.name;
  return `${zoneName(lat, lng)}, Pune`;
}
