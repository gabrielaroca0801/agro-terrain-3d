import { ProbeTimeoutError, fetchJsonWithTimeout, isCallerAbortError } from '../http';
import type { IgacColombiaResult, IgacProductItem } from '../types';

const IGAC_HOSTS = [
  'https://mapas.igac.gov.co',
  'https://mapas2.igac.gov.co',
];

const IGAC_SERVICE_PATH =
  '/server/rest/services/carto/ProductosCartograficosVigentes/MapServer/0/query';

/**
 * Comprueba si el centroide cae dentro del territorio continental/insular de Colombia.
 */
export function isInColombia(lat: number, lng: number): boolean {
  return lat >= -4.3 && lat <= 13.5 && lng >= -79.1 && lng <= -66.8;
}

interface EsriQueryResponse {
  features?: { attributes?: Record<string, unknown> }[];
  error?: { message?: string };
}

function pickAttr(attrs: Record<string, unknown>, candidates: string[]): string | undefined {
  const entries = Object.entries(attrs);
  for (const key of candidates) {
    const target = key.toLowerCase();
    const match = entries.find(([k]) => k.toLowerCase() === target);
    if (match && match[1] !== null && match[1] !== undefined) {
      const val = String(match[1]).trim();
      if (val && val.toLowerCase() !== 'null' && val !== 'undefined') return val;
    }
  }
  return undefined;
}

function extractYear(raw?: string): string | undefined {
  if (!raw) return undefined;
  const num = Number(raw);
  // ArcGIS a veces entrega timestamps epoch en ms
  if (Number.isFinite(num) && num > 100_000_000_000) {
    return String(new Date(num).getUTCFullYear());
  }
  const match = raw.match(/(19|20)\d{2}/);
  return match ? match[0] : raw.slice(0, 10);
}

/**
 * Sonda 2: Verificador oficial de Productos Cartográficos Vigentes del IGAC Colombia
 * (MDE, Ortoimágenes, Cartografía Básica). No hace fetch fuera de Colombia.
 */
export async function probeIgacColombia(
  centroid: { lat: number; lng: number },
  signal?: AbortSignal,
): Promise<IgacColombiaResult> {
  if (!isInColombia(centroid.lat, centroid.lng)) {
    return {
      status: 'out-of-coverage',
      products: [],
      message: 'Fuera de Colombia (solo aplica para territorio colombiano).',
    };
  }

  const query =
    `?geometry=${centroid.lng.toFixed(6)},${centroid.lat.toFixed(6)}` +
    `&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects` +
    `&outFields=*&returnGeometry=false&f=json`;

  let lastTimedOut = false;

  for (const host of IGAC_HOSTS) {
    const url = `${host}${IGAC_SERVICE_PATH}${query}`;
    try {
      const json = await fetchJsonWithTimeout<EsriQueryResponse>(url, signal);
      if (json.error) {
        continue;
      }

      const features = Array.isArray(json.features) ? json.features : [];
      if (features.length === 0) {
        return {
          status: 'none-found',
          products: [],
          hostUsed: host,
          message: 'IGAC respondió sin productos cartográficos vigentes indexados en este punto.',
        };
      }

      const products: IgacProductItem[] = [];
      const seen = new Set<string>();

      for (const f of features) {
        const attrs = f.attributes ?? {};
        const type =
          pickAttr(attrs, [
            'TIPO_PRODUCTO',
            'PRODUCTO',
            'TIPO',
            'CATEGORIA',
            'CLASE',
            'NOMBRE_PRODUCTO',
          ]) ?? 'Producto Cartográfico';
        const name =
          pickAttr(attrs, [
            'NOMBRE',
            'TITULO',
            'PLANCHA',
            'CODIGO_PLANCHA',
            'MUNICIPIO',
            'PRODUCTO',
          ]) ?? type;
        const scale = pickAttr(attrs, ['ESCALA', 'ESCALA_MAPA', 'RESOLUCION', 'GSD']);
        const year =
          extractYear(
            pickAttr(attrs, [
              'ANO',
              'ANIO',
              'AÑO',
              'VIGENCIA',
              'FECHA',
              'FECHA_TOMA',
              'FECHA_PUBLICACION',
            ]),
          ) ?? extractYear(name);
        const link = pickAttr(attrs, ['URL', 'ENLACE', 'LINK', 'URL_DESCARGA', 'METADATO']);

        const dedupKey = `${type}|${name}|${scale ?? ''}|${year ?? ''}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        products.push({
          name,
          type,
          scale: scale ? (scale.startsWith('1:') ? scale : scale) : undefined,
          year,
          url: link && /^https?:\/\//i.test(link) ? link : undefined,
        });
      }

      return {
        status: 'ok',
        products: products.slice(0, 8),
        hostUsed: host,
      };
    } catch (err) {
      if (isCallerAbortError(err, signal)) throw err;
      if (err instanceof ProbeTimeoutError) {
        lastTimedOut = true;
      }
      // Intentar siguiente espejo sin lanzar error no capturado
    }
  }

  return {
    status: 'cors-blocked',
    products: [],
    message: lastTimedOut
      ? 'El servidor del IGAC tardó demasiado en responder. Consulta o descarga el MDE/Ortoimagen desde Colombia en Mapas.'
      : 'Consulta directa restringida por CORS/red en el servidor del IGAC. Abre Colombia en Mapas con las coordenadas copiadas.',
  };
}
