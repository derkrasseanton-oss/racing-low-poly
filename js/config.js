// ------------------------------------------------------------
//  Low Poly Racer – zentrale Einstellungen
// ------------------------------------------------------------

// Kenney-Kacheln sind 10x10 Modell-Einheiten groß. TS skaliert sie in die Spielwelt.
const TS = 0.9;

export const CONFIG = {
  TS,                   // Maßstab der Streckenkacheln
  TILE: 10 * TS,        // Kantenlänge einer Kachel in der Welt
  CS: 0.9,              // Maßstab der Fahrzeuge
  HW: 4.5 * TS,         // Abstand Streckenmitte -> Innenseite der Bande
  WALL: 0.5 * TS,       // Dicke der Bande (bis zum Kachelrand)
  BASE_Y: 3.4,          // Höhe der (flachen) Strecke
  SPACING: 1.0,         // Abstand der Streckenpunkte
  SPEED_KMH: 6.0,       // Umrechnung Einheiten/s -> km/h (Anzeige)
  PROTOCOL: 2,          // Netzwerk-Protokollversion
  PEER_PREFIX: 'lowpolyracer-v1-',
  // Optional eigener PeerJS-Server, z.B. { host: 'peer.example.com', port: 443, path: '/', secure: true }
  // null = kostenloser öffentlicher PeerJS-Server
  PEER_SERVER: null,
  MAX_PLAYERS: 8,
  NET_HZ: 20,
};

export const CAR_COLORS = [
  '#e8322e', '#ffc61a', '#2f7cf6', '#f2f2ee', '#ff7a1a',
  '#2fbf62', '#8f4ce8', '#23262d', '#ff5fa8', '#16c2c8',
];

// Fahrzeuge aus Kenneys "Starter Kit Racing" (CC0).
// body = Farbfeld der Karosserie in colormap.png (Spalte, Zeile) -> wird in der gewählten Farbe eingefärbt
// Fahrwerte: maxSpeed (Einheiten/s), accel (Ansprechen Gas), push (Beschleunigung), grip (Seitenhaftung),
// yaw (max. Drehrate wie im Kit, rad/s), brake, coast (Rollwiderstand), mass
export const CAR_TYPES = {
  pickup:  { label: 'Pickup',   model: 'vehicle-truck-yellow', body: [7, 2], color: '#ffc61a', maxSpeed: 20.5, accel: 5.5, push: 1.3,  grip: 5.4, yaw: 4.0, brake: 3.4, coast: 0.55, mass: 1.0 },
  rancher: { label: 'Rancher',  model: 'vehicle-truck-red',    body: [11, 2], color: '#e8322e', maxSpeed: 20.0, accel: 5.5, push: 1.25, grip: 5.9, yaw: 3.9, brake: 3.6, coast: 0.6, mass: 1.15 },
  surfer:  { label: 'Surfer',   model: 'vehicle-truck-green',  body: [1, 3], color: '#2fbf62', maxSpeed: 21.0, accel: 5.0, push: 1.2,  grip: 5.1, yaw: 3.9, brake: 3.3, coast: 0.5, mass: 1.1 },
  kombi:   { label: 'Kombi',    model: 'vehicle-truck-purple', body: [1, 1], color: '#8f4ce8', maxSpeed: 20.5, accel: 5.5, push: 1.35, grip: 5.5, yaw: 4.05, brake: 3.4, coast: 0.55, mass: 1.05 },
  moto:    { label: 'Motorrad', model: 'vehicle-motorcycle',   body: [1, 3], color: '#16c2c8', maxSpeed: 22.0, accel: 6.5, push: 1.45, grip: 4.6, yaw: 4.4, brake: 3.8, coast: 0.45, mass: 0.7, bike: true },
};
// alte gespeicherte Autotypen -> neue Fahrzeuge
export const LEGACY_CAR = { rally: 'pickup', sport: 'kombi', buggy: 'moto', truck: 'rancher' };

export const BOT_NAMES = [
  'Turbo Tina', 'Drift Dieter', 'Vollgas Vroni', 'Kurven Kalle', 'Nitro Nils',
  'Rasante Rosi', 'Bremsen Ben', 'Schotter Susi', 'Blitz Bernd', 'Piste Paula',
  'Speedy Sepp', 'Funken Frieda', 'Gummi Gustav', 'Rallye Rita',
];

export const BIOMES = {
  meadow: {
    label: 'Blumenwiese',
    ground: [0x5d9b33, 0x72b03c, 0x88bf48, 0x66a238],
    dirt: 0x7b6846, rock: 0x8a8378, sand: 0xdcc58e,
    hill: 11, water: -5.5,
    blade: [0x3a7522, 0x9ccf58],
    flowers: [0x4a74f0, 0xf4f7ff, 0x6f97ff, 0xffd447],
    flowerDensity: 1.0, grassDensity: 1.0,
    trees: [['pine', 0.42], ['round', 0.38], ['roundRed', 0.12], ['bush', 0.08]],
    treeDensity: 1.0,
    leaves: [0x3d8a37, 0x4f9b3a, 0x2f7a31],
    red: [0xd9452a, 0xe5672b],
    pine: [0x2c6a3c, 0x356f3f],
    hedge: [0x3f8f32, 0x4ea33a],
    rocks: 0.35, rockColor: 0x8b867d,
    waterShallow: 0x5fd6c6, waterDeep: 0x1d6c93, foam: 0xffffff,
    fogTint: 0xd6e8f2, hemiGround: 0x4f6d2c,
  },
  beach: {
    label: 'Tropenstrand',
    ground: [0x7fb247, 0x93c255, 0x6ea43c, 0xa4c86a],
    dirt: 0xbfa778, rock: 0x9a8f80, sand: 0xf2dfa8,
    hill: 6, water: -0.8, coast: true,
    blade: [0x5d9a33, 0xb5d96a],
    flowers: [0xff6fae, 0xfff3a8, 0xff9a3c],
    flowerDensity: 0.5, grassDensity: 0.8,
    trees: [['palm', 0.62], ['round', 0.2], ['bush', 0.18]],
    treeDensity: 0.85,
    leaves: [0x3d9a46, 0x55ad44],
    red: [0xff7a3c, 0xf25c54],
    pine: [0x2e7d4a, 0x2f6f45],
    hedge: [0x4a9e3c, 0x5fb446],
    rocks: 0.25, rockColor: 0xa09482,
    waterShallow: 0x46e0d4, waterDeep: 0x1380b8, foam: 0xffffff,
    fogTint: 0xd9f1f7, hemiGround: 0x8a8a52,
  },
  autumn: {
    label: 'Herbstwald',
    ground: [0x8a963a, 0x9e9640, 0x788636, 0xb09243],
    dirt: 0x7a5a3a, rock: 0x857b70, sand: 0xcdb487,
    hill: 13, water: -6,
    blade: [0x66722a, 0xc8ae4c],
    flowers: [0xf09a2a, 0xd8452c, 0xf4d24a],
    flowerDensity: 0.7, grassDensity: 0.9,
    trees: [['roundOrange', 0.34], ['roundRed', 0.24], ['roundYellow', 0.2], ['pine', 0.22]],
    treeDensity: 1.1,
    leaves: [0xe0782a, 0xd95a22, 0xf0a23a],
    red: [0xc8321f, 0xb22a2a, 0xd8452c],
    yellow: [0xf4c430, 0xe8b02a, 0xf2d04a],
    pine: [0x2d5a38, 0x37603a],
    hedge: [0xb8862f, 0x9a8a2e],
    rocks: 0.4, rockColor: 0x7f776e,
    waterShallow: 0x5bbfb0, waterDeep: 0x235f7d, foam: 0xf4f1e6,
    fogTint: 0xf0dcc0, hemiGround: 0x6b5a30,
  },
  winter: {
    label: 'Winterland',
    ground: [0xeef3f9, 0xe2eaf4, 0xf7faff, 0xdbe5f0],
    dirt: 0xb4bfcc, rock: 0x77818f, sand: 0xe9eef5,
    hill: 14, water: -5, ice: true,
    blade: [0x8ea392, 0xe4eeee],
    flowers: [],
    flowerDensity: 0, grassDensity: 0.22,
    trees: [['pineSnow', 0.82], ['roundSnow', 0.18]],
    treeDensity: 1.0,
    leaves: [0x6d8a70, 0x7d9a80],
    pine: [0x24513f, 0x2c5945],
    hedge: [0xdde8ee, 0xc6d6e0],
    rocks: 0.35, rockColor: 0x8d96a3,
    waterShallow: 0xc4e8f6, waterDeep: 0x86b8da, foam: 0xffffff,
    fogTint: 0xe3edf6, hemiGround: 0xbfd0e4,
  },
  canyon: {
    label: 'Canyon',
    ground: [0xd98a4a, 0xe39a58, 0xc9763d, 0xe8a868],
    dirt: 0xb7653a, rock: 0xc0623a, sand: 0xf0b77a,
    hill: 9, water: -7, canyon: true,
    blade: [0x8f7f36, 0xd8c46a],
    flowers: [0xf2d25a, 0xe85a3a],
    flowerDensity: 0.25, grassDensity: 0.35,
    trees: [['cactus', 0.45], ['bushDry', 0.35], ['palm', 0.2]],
    treeDensity: 0.6,
    leaves: [0x7a8a3a, 0x8f9a45],
    pine: [0x55703a, 0x5f7a40],
    hedge: [0x9a8a45, 0x8a7a3a],
    rocks: 1.0, rockColor: 0xc4683c, mesas: true,
    waterShallow: 0x6fd0c0, waterDeep: 0x2a7f8f, foam: 0xfff4e0,
    fogTint: 0xf3d2b0, hemiGround: 0x9a5c38,
  },
};

export const TIMES = {
  day: {
    label: 'Tag', sun: [0.42, 0.84, 0.34], sunColor: 0xfff1dc, sunI: 2.5,
    hemiSky: 0xcfe4ff, hemiI: 1.0, skyTop: 0x3f86e0, skyHor: 0xcfe6ff,
    exposure: 1.0, fogD: 0.0019, night: false, env: 0.8,
  },
  sunset: {
    label: 'Abend', sun: [-0.72, 0.3, 0.62], sunColor: 0xffa35a, sunI: 2.1,
    hemiSky: 0xffc8a8, hemiI: 0.75, skyTop: 0x2f4a8a, skyHor: 0xffa46a,
    exposure: 1.05, fogD: 0.0022, night: false, env: 0.6,
  },
  night: {
    label: 'Nacht', sun: [0.3, 0.76, -0.55], sunColor: 0x9db4ff, sunI: 0.75,
    hemiSky: 0x4a62a8, hemiI: 0.7, skyTop: 0x040815, skyHor: 0x17233f,
    exposure: 1.3, fogD: 0.0026, night: true, env: 0.45,
  },
};

export const WEATHERS = {
  clear:    { label: 'Klar',        grip: 1.0,  wind: 1.0, fog: 1.0, sun: 1.0 },
  rain:     { label: 'Regen',       grip: 0.86, wind: 1.5, fog: 2.8, sun: 0.42, rain: 1.0, gain: 0.42, overcast: 0.85 },
  storm:    { label: 'Gewitter',    grip: 0.8,  wind: 2.6, fog: 3.6, sun: 0.26, rain: 1.6, gain: 0.3, overcast: 0.95, lightning: true },
  snow:     { label: 'Schnee',      grip: 0.78, wind: 1.1, fog: 2.4, sun: 0.7,  snow: 1.0, gain: 0.6, overcast: 0.45 },
  blizzard: { label: 'Schneesturm', grip: 0.72, wind: 2.4, fog: 6.5, sun: 0.5,  snow: 2.2, gain: 0.55, overcast: 0.75, gusts: true },
  fog:      { label: 'Nebel',       grip: 0.95, wind: 0.6, fog: 10.5, sun: 0.45, mist: true, gain: 0.7, overcast: 0.9 },
};

export const QUALITY = {
  low:    { label: 'Niedrig', pixelRatio: 1.0,  shadows: false, shadowSize: 0,    grass: 0.22, trees: 0.55, cell: 5,   aa: false, post: false },
  medium: { label: 'Mittel',  pixelRatio: 1.35, shadows: true,  shadowSize: 1024, grass: 0.5,  trees: 0.8,  cell: 3.5, aa: true,  post: false },
  high:   { label: 'Hoch',    pixelRatio: 2.0,  shadows: true,  shadowSize: 2048, grass: 1.0,  trees: 1.0,  cell: 2.5, aa: true,  post: true },
};
