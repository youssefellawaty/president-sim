// Splits polygons that cross the ±180 meridian so MapLibre does not draw them as
// long horizontal streaks across the map.
const EPS = 1e-9;

// Make longitudes continuous around the ring (179 -> 181 instead of -179).
function unwrap(ring) {
  const out = [ring[0].slice()];
  for (let i = 1; i < ring.length; i++) {
    let lon = ring[i][0];
    const prev = out[i - 1][0];
    while (lon - prev > 180) lon -= 360;
    while (lon - prev < -180) lon += 360;
    out.push([lon, ring[i][1]]);
  }
  return out;
}

// Keep the part of the ring where lon <= edge (side = 'left') or lon >= edge (side = 'right').
function clip(ring, edge, side) {
  const inside = (p) => (side === 'left' ? p[0] <= edge + EPS : p[0] >= edge - EPS);
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const ain = inside(a);
    const bin = inside(b);
    if (ain) out.push(a);
    if (ain !== bin) {
      const t = (edge - a[0]) / (b[0] - a[0]);
      out.push([edge, a[1] + t * (b[1] - a[1])]);
    }
  }
  return out;
}

export function splitFeature(feature) {
  const g = feature.geometry;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  const result = [];
  for (const poly of polys) {
    const ring = unwrap(poly[0]);
    const lons = ring.map((p) => p[0]);
    const lo = Math.min(...lons);
    const hi = Math.max(...lons);
    if (lo >= -180 && hi <= 180) { result.push(poly); continue; }
    const west = clip(ring, 180, 'left');
    const east = clip(ring, 180, 'right').map(([x, y]) => [x - 360, y]);
    if (west.length > 3) result.push([west]);
    if (east.length > 3) result.push([east]);
  }
  if (!result.length) return feature;
  return { ...feature, geometry: { type: 'MultiPolygon', coordinates: result } };
}
