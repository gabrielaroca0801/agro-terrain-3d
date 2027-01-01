import type { GpsCoord, GpsVertexSeed } from './types';

export interface ParsedVertexDraft {
  id: string;
  label: string;
  gps: GpsCoord;
}

export interface TextParseResult {
  vertices: ParsedVertexDraft[];
  ignoredLines: string[];
  errors: string[];
}

function isValidGps(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Normaliza un número con coma decimal europea/latinoamericana (ej. "-76,6342") a punto decimal.
 */
function parseFlexibleNumber(token: string): number {
  const cleaned = token.trim().replace(',', '.');
  return Number(cleaned);
}

/**
 * Parser inteligente para listas de coordenadas pegadas desde WhatsApp, Excel, Google Sheets o Maps.
 * Acepta separadores por coma, punto y coma, tabulación, espacio y etiquetas como "P1: 2.19, -76.63".
 */
export function parseCoordinateText(rawText: string): TextParseResult {
  const lines = rawText.split(/\r?\n/);
  const vertices: ParsedVertexDraft[] = [];
  const ignoredLines: string[] = [];
  const errors: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;

    // Saltar encabezados típicos de Excel/CSV (ej. "ID, Lat, Lng")
    if (/^(id|punto|vertice|vértice|nombre|lat)/i.test(line) && !/\d+\.\d+/.test(line)) {
      ignoredLines.push(line);
      continue;
    }

    let label = '';
    let body = line;

    // Extraer etiqueta opcional antes de ":" o "=" (ej. "P1 (Noroeste): 2.1929, -76.6342")
    const labelMatch = line.match(/^([^:=]+?)[:=]\s*(.+)$/);
    if (labelMatch && !/^-?\d/.test(labelMatch[1].trim())) {
      label = labelMatch[1].trim();
      body = labelMatch[2].trim();
    } else if (/^P\d+\b/i.test(line)) {
      const pMatch = line.match(/^(P\d+)(?:\s*\([^)]*\))?[\s,;:\t-]+(.+)$/i);
      if (pMatch) {
        label = pMatch[1].toUpperCase();
        body = pMatch[2].trim();
      }
    }

    // Caso 1: separado por punto y coma o tabulación (permite comas decimales tipo Excel ES)
    let lat = NaN;
    let lng = NaN;

    if (body.includes('\t') || body.includes(';')) {
      const parts = body
        .split(/[\t;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const numericParts = parts
        .map((p) => ({ raw: p, val: parseFlexibleNumber(p) }))
        .filter((x) => Number.isFinite(x.val));

      if (numericParts.length >= 2) {
        if (!label && parts.length > numericParts.length) {
          label = parts[0];
        }
        lat = numericParts[0].val;
        lng = numericParts[1].val;
      }
    }

    // Caso 2: extracción robusta por expresión regular de números decimales con signo (coma o espacio)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      // Quitar prefijo de numeración tipo "1) " o "1. " si hay más de 2 números
      const cleaned = body.replace(/^\d+\s*[)\-.]\s+/, '');
      const nums = cleaned.match(/-?\d+(?:\.\d+)?/g);
      if (nums && nums.length >= 2) {
        lat = Number(nums[0]);
        lng = Number(nums[1]);
      }
    }

    if (isValidGps(lat, lng)) {
      const idx = vertices.length + 1;
      const id = `P${idx}`;
      vertices.push({
        id,
        label: label || `Vértice ${idx}`,
        gps: { lat, lng },
      });
    } else {
      errors.push(`Línea ${i + 1}: no se encontraron coordenadas válidas ("${line.slice(0, 40)}").`);
    }
  }

  return { vertices, ignoredLines, errors };
}

/**
 * Elimina el último punto si cierra exactamente el anillo con el primero (estándar GeoJSON / KML).
 */
function stripClosingVertex(coords: GpsCoord[]): GpsCoord[] {
  if (coords.length < 4) return coords;
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (Math.abs(first.lat - last.lat) < 1e-8 && Math.abs(first.lng - last.lng) < 1e-8) {
    return coords.slice(0, -1);
  }
  return coords;
}

/**
 * Extrae el anillo exterior de un archivo GeoJSON (Feature, FeatureCollection, Polygon o MultiPolygon).
 */
export function parseGeoJsonPolygon(rawJson: string): {
  ok: true;
  vertices: ParsedVertexDraft[];
  name?: string;
} | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    let geometry: Record<string, unknown> | null = null;
    let name: string | undefined;

    if (parsed.type === 'FeatureCollection' && Array.isArray(parsed.features)) {
      const polyFeature = (parsed.features as Record<string, unknown>[]).find((f) => {
        const g = f.geometry as Record<string, unknown> | undefined;
        return g && (g.type === 'Polygon' || g.type === 'MultiPolygon');
      });
      if (polyFeature) {
        geometry = polyFeature.geometry as Record<string, unknown>;
        const props = polyFeature.properties as Record<string, unknown> | undefined;
        if (typeof props?.name === 'string') name = props.name;
      }
    } else if (parsed.type === 'Feature' && parsed.geometry) {
      geometry = parsed.geometry as Record<string, unknown>;
      const props = parsed.properties as Record<string, unknown> | undefined;
      if (typeof props?.name === 'string') name = props.name;
    } else if (parsed.type === 'Polygon' || parsed.type === 'MultiPolygon') {
      geometry = parsed;
    }

    if (!geometry || !Array.isArray(geometry.coordinates)) {
      return { ok: false, error: 'El archivo GeoJSON no contiene un polígono válido.' };
    }

    let rawRing: unknown[] | null = null;
    if (geometry.type === 'Polygon') {
      rawRing = (geometry.coordinates as unknown[][])[0] ?? null;
    } else if (geometry.type === 'MultiPolygon') {
      rawRing = ((geometry.coordinates as unknown[][][])[0]?.[0] as unknown[]) ?? null;
    }

    if (!rawRing || !Array.isArray(rawRing)) {
      return { ok: false, error: 'No se encontró el anillo exterior del polígono GeoJSON.' };
    }

    const gpsList: GpsCoord[] = [];
    for (const item of rawRing) {
      if (Array.isArray(item) && item.length >= 2) {
        const lng = Number(item[0]);
        const lat = Number(item[1]);
        if (isValidGps(lat, lng)) {
          gpsList.push({ lat, lng });
        }
      }
    }

    const cleaned = stripClosingVertex(gpsList);
    if (cleaned.length < 3) {
      return { ok: false, error: 'El polígono GeoJSON debe tener al menos 3 vértices válidos.' };
    }

    return {
      ok: true,
      name,
      vertices: cleaned.map((gps, idx) => ({
        id: `P${idx + 1}`,
        label: `Vértice ${idx + 1}`,
        gps,
      })),
    };
  } catch {
    return { ok: false, error: 'El archivo GeoJSON no es un JSON válido.' };
  }
}

/**
 * Extrae las coordenadas de un polígono KML (Google Earth / Google My Maps).
 * Funciona tanto en navegador como en Node/Vitest.
 */
export function parseKmlPolygon(rawKml: string): {
  ok: true;
  vertices: ParsedVertexDraft[];
  name?: string;
} | { ok: false; error: string } {
  const nameMatch = rawKml.match(/<name>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/name>/i);
  const name = nameMatch?.[1]?.trim();

  // Preferir el bloque <coordinates> dentro de <Polygon> o <LinearRing>
  const polyBlock = rawKml.match(/<Polygon[\s\S]*?<\/Polygon>/i)?.[0] ?? rawKml;
  const coordsMatch = polyBlock.match(/<coordinates[^>]*>([\s\S]*?)<\/coordinates>/i);
  if (!coordsMatch) {
    return { ok: false, error: 'No se encontró una etiqueta <coordinates> válida en el KML.' };
  }

  const tokens = coordsMatch[1].trim().split(/\s+/).filter(Boolean);
  const gpsList: GpsCoord[] = [];

  for (const tok of tokens) {
    // Formato KML estándar: lng,lat[,altitude]
    const parts = tok.split(',');
    if (parts.length >= 2) {
      const lng = Number(parts[0]);
      const lat = Number(parts[1]);
      if (isValidGps(lat, lng)) {
        gpsList.push({ lat, lng });
      }
    }
  }

  const cleaned = stripClosingVertex(gpsList);
  if (cleaned.length < 3) {
    return { ok: false, error: 'El polígono KML debe contener al menos 3 vértices válidos.' };
  }

  return {
    ok: true,
    name,
    vertices: cleaned.map((gps, idx) => ({
      id: `P${idx + 1}`,
      label: `Vértice ${idx + 1}`,
      gps,
    })),
  };
}

/**
 * Exporta un polígono de N vértices en formato estándar GeoJSON (RFC 7946).
 */
export function serializePolygonToGeoJson(
  gpsVertices: GpsCoord[],
  metadata: { name: string; areaM2: number; activePlants?: number; totalPosts?: number },
): string {
  const ring = gpsVertices.map((g) => [Number(g.lng.toFixed(7)), Number(g.lat.toFixed(7))]);
  if (ring.length >= 3) {
    ring.push([...ring[0]]);
  }
  const fc = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          name: metadata.name,
          areaM2: Number(metadata.areaM2.toFixed(2)),
          activePlants: metadata.activePlants ?? 0,
          totalPosts: metadata.totalPosts ?? 0,
          generator: 'Agro Terrain 3D',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [ring],
        },
      },
    ],
  };
  return JSON.stringify(fc, null, 2);
}

/**
 * Exporta un polígono de N vértices en formato KML compatible con Google Earth.
 */
export function serializePolygonToKml(
  gpsVertices: GpsCoord[],
  metadata: { name: string; areaM2: number; vertexIds?: string[] },
): string {
  const closed = gpsVertices.length >= 3 ? [...gpsVertices, gpsVertices[0]] : gpsVertices;
  const coordString = closed
    .map((g) => `${g.lng.toFixed(7)},${g.lat.toFixed(7)},0`)
    .join(' ');

  const escapedName = metadata.name
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const vertexPlacemarks = gpsVertices
    .map((g, idx) => {
      const vid = (metadata.vertexIds?.[idx] ?? `P${idx + 1}`)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      return `    <Placemark>
      <name>${vid}</name>
      <Point>
        <coordinates>${g.lng.toFixed(7)},${g.lat.toFixed(7)},0</coordinates>
      </Point>
    </Placemark>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapedName}</name>
    <Style id="agroPlotStyle">
      <LineStyle>
        <color>ff577804</color>
        <width>3</width>
      </LineStyle>
      <PolyStyle>
        <color>4d81b910</color>
      </PolyStyle>
    </Style>
    <Placemark>
      <name>${escapedName}</name>
      <description>Área: ${metadata.areaM2.toFixed(2)} m² — Generado con Agro Terrain 3D</description>
      <styleUrl>#agroPlotStyle</styleUrl>
      <Polygon>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>${coordString}</coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>
${vertexPlacemarks}
  </Document>
</kml>`;
}

/**
 * Convierte un arreglo de vértices editados a `GpsVertexSeed[]` uniformes (N >= 3).
 */
export function toVertexSeeds(drafts: ParsedVertexDraft[]): GpsVertexSeed[] {
  return drafts.map((d, idx) => ({
    id: `P${idx + 1}`,
    shortLabel: d.label || `Vértice ${idx + 1}`,
    photoRef: `P${idx + 1}`,
    cardinalHint: idx === 0 ? 'Origen (0,0)' : idx === 1 ? 'Eje +X' : `Vértice ${idx + 1}`,
    gps: { ...d.gps },
  }));
}
