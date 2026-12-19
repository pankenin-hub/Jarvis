// WMO-Wettercodes (Open-Meteo) → deutscher Text + einfaches Linien-Symbol
const P = 'fill="none" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"';
const svg = (d) => `<svg viewBox="0 0 24 24" ${P} aria-hidden="true">${d}</svg>`;
const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>';
const MOON = '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>';
const CLOUD = '<path d="M7 18h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.6 1.6A3.2 3.2 0 0 0 7 18z"/>';
const PART = '<path d="M8 7.5a3.5 3.5 0 0 1 6.3-1.2"/><path d="M8 3v1M3.8 7.5h1M4.8 4.3l.7.7"/><path d="M8 20h9a3.5 3.5 0 0 0 0-7 4.8 4.8 0 0 0-9.2 1.4A2.8 2.8 0 0 0 8 20z"/>';
const RAIN = '<path d="M7 14h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.6 1.6A3.2 3.2 0 0 0 7 14z"/><path d="M8 17l-1 3M12 17l-1 3M16 17l-1 3"/>';
const SNOW = '<path d="M7 14h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.6 1.6A3.2 3.2 0 0 0 7 14z"/><path d="M8 18h.01M12 20h.01M16 18h.01M10 21h.01M14 22h.01"/>';
const FOG = '<path d="M4 9h16M3 13h18M5 17h14"/>';
const STORM = '<path d="M7 14h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.6 1.6A3.2 3.2 0 0 0 7 14z"/><path d="M13 14l-2 4h3l-2 4"/>';

const TABLE = [
  [[0], 'Klar', null],
  [[1], 'Überwiegend klar', null],
  [[2], 'Teilweise bewölkt', PART],
  [[3], 'Bewölkt', CLOUD],
  [[45, 48], 'Nebel', FOG],
  [[51, 53, 55, 56, 57], 'Nieselregen', RAIN],
  [[61, 63, 65, 66, 67, 80, 81, 82], 'Regen', RAIN],
  [[71, 73, 75, 77, 85, 86], 'Schnee', SNOW],
  [[95, 96, 99], 'Gewitter', STORM],
];

export function weatherInfo(code, isDay = true) {
  const hit = TABLE.find(([codes]) => codes.includes(code)) || [[], 'Unbekannt', CLOUD];
  return { text: hit[1], icon: svg(hit[2] || (isDay ? SUN : MOON)) };
}
