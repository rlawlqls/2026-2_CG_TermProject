# Deokjin Park map data

## Files

- `deokjin-map.geojson`: WGS84 source features extracted from OpenStreetMap.
- `deokjin-map-local.json`: the same features converted to project-local X/Z
  coordinates and grouped as park boundary, water, paths, and buildings.
- `../../scripts/prepare-map-data.mjs`: reproducible download/filter/conversion
  script.

## Fixed scope and coordinates

- Main park object: OpenStreetMap way `471381476` (`덕진공원`).
- Main lake object: OpenStreetMap relation `6955387` (`덕진호수`).
- Center: latitude `35.8486132`, longitude `127.1230441`.
- Source request box: south `35.8465`, west `127.1200`, north `35.8506`, east
  `127.1260`.
- Only paths, buildings, and water features with geometry inside the main park
  boundary are retained.
- X points east and Z points south (north is negative Z).
- The project's 0.7 linear scale is applied exactly once during conversion.
- Final local bounds: X `-204.426` to `172.636`, Z `-136.851` to `142.956`.

Geographic data attribution: © OpenStreetMap contributors,
https://www.openstreetmap.org/copyright

