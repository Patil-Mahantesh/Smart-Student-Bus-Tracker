const OSRM_ROUTE_URL = "https://router.project-osrm.org/route/v1/driving";

export async function fetchOsrmRoute(
  points,
  { signal, steps = false } = {}
) {
  const coordinates = (Array.isArray(points) ? points : []).filter(
    (point) =>
      point &&
      point.latitude != null &&
      point.longitude != null &&
      Number.isFinite(Number(point.latitude)) &&
      Number.isFinite(Number(point.longitude)) &&
      Math.abs(Number(point.latitude)) <= 90 &&
      Math.abs(Number(point.longitude)) <= 180
  );

  if (coordinates.length < 2) return null;

  const path = coordinates
    .map((point) => `${Number(point.longitude)},${Number(point.latitude)}`)
    .join(";");
  const response = await fetch(
    `${OSRM_ROUTE_URL}/${path}?overview=full&geometries=geojson&steps=${steps}`,
    { signal }
  );
  const data = await response.json();

  if (!response.ok || data.code !== "Ok" || !data.routes?.length) {
    throw new Error(
      data.message || "No driving route could be found for these stops."
    );
  }

  return data.routes[0];
}

export function osrmRouteToLeafletPositions(route) {
  return (route?.geometry?.coordinates || [])
    .filter(
      (coordinate) =>
        Array.isArray(coordinate) &&
        Number.isFinite(coordinate[0]) &&
        Number.isFinite(coordinate[1])
    )
    .map(([longitude, latitude]) => [latitude, longitude]);
}
