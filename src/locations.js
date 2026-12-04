// heading: compass degrees the player faces at spawn (0 = north, 90 = east).
// Spawn points are placed on the carriageway of wide streets with good Google 3D coverage.
export const PRESETS = [
  { id: 'hn-hoguom', name: 'Hà Nội — Hồ Gươm (Hồ Hoàn Kiếm)', lat: 21.030170, lon: 105.853880, heading: 180, dataFile: 'data/hoankiem.json', handBuilt: true },
  { id: 'la-hollywood', name: 'Los Angeles — Hollywood Blvd', lat: 34.101580, lon: -118.331650, heading: 90 },
  { id: 'la-downtown', name: 'Los Angeles — Downtown (Figueroa St)', lat: 34.050880, lon: -118.260020, heading: 30 },
  { id: 'nyc-times', name: 'New York — 7th Ave / Times Square', lat: 40.757040, lon: -73.986400, heading: 29 },
  { id: 'miami-ocean', name: 'Miami Beach — Ocean Drive', lat: 25.780300, lon: -80.130600, heading: 15 },
  { id: 'vegas-strip', name: 'Las Vegas — The Strip', lat: 36.112600, lon: -115.172600, heading: 0 },
  { id: 'sf-market', name: 'San Francisco — Market St', lat: 37.789200, lon: -122.401400, heading: 225 },
  { id: 'tokyo-shibuya', name: 'Tokyo — Shibuya', lat: 35.659800, lon: 139.700600, heading: 330, driveLeft: true },
  { id: 'paris-champs', name: 'Paris — Champs-Élysées', lat: 48.871400, lon: 2.303000, heading: 120 },
  { id: 'london-whitehall', name: 'London — Whitehall', lat: 51.504300, lon: -0.126500, heading: 0, driveLeft: true },
  { id: 'hcm-lelo', name: 'TP. Hồ Chí Minh — Lê Lợi (Q.1)', lat: 10.773250, lon: 106.700400, heading: 45 },
  { id: 'hcm-nguyenhue', name: 'TP. Hồ Chí Minh — Tôn Đức Thắng', lat: 10.774700, lon: 106.706200, heading: 40 },
  { id: 'dn-bachdang', name: 'Đà Nẵng — Bạch Đằng', lat: 16.067500, lon: 108.224300, heading: 180 },
];

// Parses Google Maps / Street View URLs:
//   .../@10.7743,106.7038,3a,75y,90.5h,95t/...   (Street View: h = heading)
//   .../@10.7743,106.7038,17z
//   ...?q=10.77,106.70  or  ...!3d10.77!4d106.70
export function parseMapsUrl(text) {
  if (!text) return null;
  const s = decodeURIComponent(text.trim());
  let lat, lon, heading = null;
  let m = s.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (m) { lat = +m[1]; lon = +m[2]; }
  if (lat === undefined) {
    m = s.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
    if (m) { lat = +m[1]; lon = +m[2]; }
  }
  if (lat === undefined) {
    m = s.match(/(?:q|ll|query|cbll|viewpoint)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
    if (m) { lat = +m[1]; lon = +m[2]; }
  }
  if (lat === undefined) {
    m = s.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (m) { lat = +m[1]; lon = +m[2]; }
  }
  if (lat === undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const h = s.match(/,(-?\d+(?:\.\d+)?)h[,/]/) || s.match(/[?&]heading=(-?\d+(?:\.\d+)?)/);
  if (h) heading = ((+h[1] % 360) + 360) % 360;
  return { id: 'custom', name: 'Vị trí tuỳ chọn', lat, lon, heading: heading ?? 0, fromUrl: true, driveLeft: drivesLeft(lat, lon) };
}

// Rough boxes for the larger left-hand-traffic regions.
export function drivesLeft(lat, lon) {
  const boxes = [
    [49.8, 60.9, -10.7, 1.8], // UK + Ireland
    [24, 46, 122.9, 146], // Japan
    [-44, -10, 112, 154], // Australia
    [-47.5, -34, 166, 179], // New Zealand
    [6, 35.5, 68, 89], // India
    [5.5, 20.5, 97.3, 101.8], // Thailand (kept west of Laos / Cambodia / Vietnam)
    [0.8, 7.4, 99.6, 119.3], // Malaysia + Singapore
    [-11, 6, 95, 141], // Indonesia
    [22.1, 22.6, 113.8, 114.5], // Hong Kong
    [-35, -22, 16.4, 33], // South Africa
  ];
  return boxes.some(([a, b, c, d]) => lat >= a && lat <= b && lon >= c && lon <= d);
}
