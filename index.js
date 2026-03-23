import express from "express";
import Database from "better-sqlite3";
import "dotenv/config";

/* ══════════════════════════════════════════════════════
   Variables de entorno
══════════════════════════════════════════════════════ */
const PORT    = process.env.PORT        || 3000;
const UA      = process.env.OSM_USER_AGENT || "LabUCSM/1.0 (laboratorio academico)";
const NOM_URL = process.env.NOMINATIM_URL  || "https://nominatim.openstreetmap.org";
const OSR_URL = process.env.OSRM_URL       || "https://router.project-osrm.org";
const DB_PATH = process.env.DB_PATH        || "./historial.db";

/* ══════════════════════════════════════════════════════
   Base de datos — SQLite (better-sqlite3)
══════════════════════════════════════════════════════ */
const db = new Database(DB_PATH);

// Crear tablas si no existen
db.exec(`
  CREATE TABLE IF NOT EXISTS historial_geocode (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    lat         REAL    NOT NULL,
    lon         REAL    NOT NULL,
    direccion   TEXT,
    ciudad      TEXT,
    pais        TEXT,
    consultado_en DATETIME DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS historial_ruta (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    o_lat         REAL NOT NULL,
    o_lon         REAL NOT NULL,
    d_lat         REAL NOT NULL,
    d_lon         REAL NOT NULL,
    distancia_km  REAL,
    duracion_min  REAL,
    consultado_en DATETIME DEFAULT (datetime('now','localtime'))
  );
`);

// Sentencias preparadas (más eficientes y seguras contra SQL injection)
const insertGeocode = db.prepare(`
  INSERT INTO historial_geocode (lat, lon, direccion, ciudad, pais)
  VALUES (@lat, @lon, @direccion, @ciudad, @pais)
`);

const insertRuta = db.prepare(`
  INSERT INTO historial_ruta (o_lat, o_lon, d_lat, d_lon, distancia_km, duracion_min)
  VALUES (@oLat, @oLon, @dLat, @dLon, @distancia_km, @duracion_min)
`);

/* ══════════════════════════════════════════════════════
   Express
══════════════════════════════════════════════════════ */
const app = express();

app.use(express.json());
app.use(express.static("public"));

/* ── Helper: fetch con User-Agent ── */
const osmFetch = (url) =>
  fetch(url, { headers: { "User-Agent": UA } }).then((r) => r.json());

/* ══════════════════════════════════════════════════════
   Endpoint 1: Geocodificación inversa (Nominatim)
══════════════════════════════════════════════════════ */
app.get("/api/geocode", async (req, res) => {
  const { lat, lon } = req.query;

  if (!lat || !lon) {
    return res.status(400).json({ error: "Se requieren lat y lon" });
  }

  try {
    const url = `${NOM_URL}/reverse?lat=${lat}&lon=${lon}&format=json`;
    const data = await osmFetch(url);

    const resultado = {
      direccion: data.display_name,
      ciudad:    data.address?.city || data.address?.town || null,
      pais:      data.address?.country || null,
    };

    // Guardar en historial
    insertGeocode.run({
      lat:       parseFloat(lat),
      lon:       parseFloat(lon),
      direccion: resultado.direccion,
      ciudad:    resultado.ciudad,
      pais:      resultado.pais,
    });

    res.json(resultado);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ══════════════════════════════════════════════════════
   Endpoint 2: Ruta entre dos puntos (OSRM)
══════════════════════════════════════════════════════ */
app.get("/api/ruta", async (req, res) => {
  const { oLat, oLon, dLat, dLon } = req.query;

  if (!oLat || !oLon || !dLat || !dLon) {
    return res.status(400).json({
      error: "Se requieren coordenadas de origen y destino",
    });
  }

  try {
    // OSRM usa el orden lon,lat
    const url =
      `${OSR_URL}/route/v1/driving/` +
      `${oLon},${oLat};${dLon},${dLat}?overview=false`;

    const data = await osmFetch(url);

    if (data.code !== "Ok") {
      return res.status(502).json({ error: data.code });
    }

    const ruta = data.routes[0];
    const resultado = {
      distancia_km: parseFloat((ruta.distance / 1000).toFixed(2)),
      duracion_min:  parseFloat((ruta.duration / 60).toFixed(1)),
    };

    // Guardar en historial
    insertRuta.run({
      oLat: parseFloat(oLat), oLon: parseFloat(oLon),
      dLat: parseFloat(dLat), dLon: parseFloat(dLon),
      distancia_km: resultado.distancia_km,
      duracion_min:  resultado.duracion_min,
    });

    res.json(resultado);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ══════════════════════════════════════════════════════
   Endpoint 3: Consultar historial
══════════════════════════════════════════════════════ */
app.get("/api/historial", (req, res) => {
  const limite = Math.min(parseInt(req.query.limite) || 20, 100);

  const geocodes = db
    .prepare("SELECT * FROM historial_geocode ORDER BY id DESC LIMIT ?")
    .all(limite);

  const rutas = db
    .prepare("SELECT * FROM historial_ruta ORDER BY id DESC LIMIT ?")
    .all(limite);

  res.json({ geocodes, rutas });
});

/* ══════════════════════════════════════════════════════
   Arranque
══════════════════════════════════════════════════════ */
app.listen(PORT, () => {
  console.log(`Servidor en http://localhost:${PORT}`);
  console.log(`DB:        ${DB_PATH}`);
  console.log(`UA:        ${UA}`);
});