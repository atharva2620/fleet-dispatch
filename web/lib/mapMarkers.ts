import type { DivIcon } from "leaflet";

type LeafletLike = {
  divIcon: (options: {
    className: string;
    html: string;
    iconSize: [number, number];
    iconAnchor: [number, number];
  }) => DivIcon;
};

export function driverMarkerIcon(
  leaflet: LeafletLike,
  driverId: string,
  options?: { stale?: boolean; low?: boolean; selected?: boolean; label?: boolean },
) {
  const classes = ["fleet-marker"];
  if (options?.stale) classes.push("stale");
  if (options?.low) classes.push("warning");
  if (options?.selected) classes.push("selected");
  const text = options?.label === false ? "" : driverId.replace(/^drv-/, "");
  return leaflet.divIcon({
    className: classes.join(" "),
    html: `<span>${text}</span>`,
    iconSize: [36, 30],
    iconAnchor: [18, 15],
  });
}

export function placeMarkerIcon(leaflet: LeafletLike, label: string, kind: "here" | "pickup" | "drop") {
  return leaflet.divIcon({
    className: `fleet-marker place-marker ${kind === "drop" ? "warning" : ""} ${kind === "here" ? "selected" : ""}`,
    html: `<span>${label}</span>`,
    iconSize: [72, 30],
    iconAnchor: [36, 15],
  });
}
