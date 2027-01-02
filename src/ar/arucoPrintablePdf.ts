/**
 * Generador de Hojas Blancas ArUco Imprimibles en PDF tamaño Carta (100% offline).
 * Usa los patrones binarios exactos de `js-aruco2` (`ARUCO_MIP_36h12`) y `jsPDF`,
 * entregando el archivo vía `saveOrShareFile` (descarga Web / compartir nativo Android).
 */

import { jsPDF } from 'jspdf';
import { saveOrShareFile } from '../mobile';
import {
  DEFAULT_ARUCO_DICTIONARY,
  createArucoDictionary,
  type ArucoDictionaryName,
} from './jsAruco2Bridge';

export const DEFAULT_ARUCO_MARKER_SIZE_CM = 18.0;
export const MIN_ARUCO_MARKER_SIZE_CM = 10.0;
export const MAX_ARUCO_MARKER_SIZE_CM = 40.0;

/** Matriz binaria completa (incluye borde negro de 1 celda): 0 = negro, 1 = blanco */
export interface ArucoMarkerMatrix {
  id: number;
  dictionaryName: ArucoDictionaryName;
  /** Tamaño total incluyendo borde negro exterior (ej. 8 para ARUCO_MIP_36h12 6x6 + borde) */
  gridSize: number;
  /** Tamaño de datos internos (ej. 6 para ARUCO_MIP_36h12) */
  dataSize: number;
  /** Matriz [row][col] donde 0 = negro y 1 = blanco */
  cells: (0 | 1)[][];
  /** Código binario plano de longitud dataSize * dataSize */
  bitString: string;
}

export interface ArucoSheetSpec {
  id: number;
  pointCode: string;
  roleTitle: string;
  arrowCaption: string;
  placementHint: string;
}

export interface ArucoPrintablePdfOptions {
  /** Incluir 2 páginas (P1 y P2) o 4 páginas (P1, P2, P3, P4). Defecto: false (2 páginas) */
  includeP3P4?: boolean;
  /** Lado físico del cuadrado negro del marcador en cm (defecto 18.0 cm; en Carta máx. seguro ~18.5 cm) */
  markerSizeCm?: number;
  /** Nombre del lote opcional para encabezado técnico */
  plotName?: string;
  /** Diccionario ArUco (defecto ARUCO_MIP_36h12) */
  dictionaryName?: ArucoDictionaryName;
}

const DEFAULT_SHEETS: ArucoSheetSpec[] = [
  {
    id: 0,
    pointCode: 'P1',
    roleTitle: 'P1 · ORIGEN',
    arrowCaption: 'APUNTAR HACIA P2 (LÍNEA BASE)',
    placementHint: 'Coloca esta hoja plana en el suelo sobre la esquina P1 con la flecha apuntando hacia P2.',
  },
  {
    id: 1,
    pointCode: 'P2',
    roleTitle: 'P2 · DIRECCIÓN',
    arrowCaption: 'MISMA ORIENTACIÓN QUE P1 (EJE P1 -> P2)',
    placementHint: 'Coloca esta hoja plana en P2 (o sobre la cuerda guía P1 -> P2) para alinear escala 1:1 y re-anclar.',
  },
  {
    id: 2,
    pointCode: 'P3',
    roleTitle: 'P3 · RE-ANCLAJE',
    arrowCaption: 'MISMA ORIENTACIÓN QUE P1 (EJE P1 -> P2)',
    placementHint: 'Hoja opcional de re-anclaje óptico automático en la esquina P3 (error -> 0 cm).',
  },
  {
    id: 3,
    pointCode: 'P4',
    roleTitle: 'P4 · RE-ANCLAJE',
    arrowCaption: 'MISMA ORIENTACIÓN QUE P1 (EJE P1 -> P2)',
    placementHint: 'Hoja opcional de re-anclaje óptico automático en la esquina P4 (error -> 0 cm).',
  },
];

export function clampArucoMarkerSizeCm(cm: number): number {
  if (!Number.isFinite(cm)) return DEFAULT_ARUCO_MARKER_SIZE_CM;
  return Number(
    Math.max(MIN_ARUCO_MARKER_SIZE_CM, Math.min(MAX_ARUCO_MARKER_SIZE_CM, cm)).toFixed(1),
  );
}

/**
 * Extrae la matriz binaria exacta (incluyendo borde negro exterior de 1 celda)
 * directamente del diccionario oficial de `js-aruco2`.
 * `0` = celda negra, `1` = celda blanca.
 */
export function getArucoMarkerMatrix(
  id: number,
  dictionaryName: ArucoDictionaryName = DEFAULT_ARUCO_DICTIONARY,
): ArucoMarkerMatrix {
  const dict = createArucoDictionary(dictionaryName);
  const code = dict.codeList[id];
  if (typeof code !== 'string') {
    throw new Error(
      `ID ArUco ${id} fuera de rango para el diccionario ${dictionaryName} (0..${dict.codeList.length - 1}).`,
    );
  }

  const gridSize = dict.markSize;
  const dataSize = gridSize - 2;
  const cells: (0 | 1)[][] = [];

  for (let row = 0; row < gridSize; row++) {
    const line: (0 | 1)[] = [];
    for (let col = 0; col < gridSize; col++) {
      const isBorder = row === 0 || col === 0 || row === gridSize - 1 || col === gridSize - 1;
      if (isBorder) {
        line.push(0);
      } else {
        const bitIdx = (row - 1) * dataSize + (col - 1);
        line.push(code[bitIdx] === '1' ? 1 : 0);
      }
    }
    cells.push(line);
  }

  return {
    id,
    dictionaryName,
    gridSize,
    dataSize,
    cells,
    bitString: code,
  };
}

/**
 * Construye un PDF tamaño Carta (215.9 × 279.4 mm) con hojas blancas ArUco a escala física exacta
 * (`180 mm × 180 mm` por defecto), amplio margen blanco quiet-zone, flecha de orientación y regla de 50 mm.
 */
export function generateArucoSheetsPdfBlob(options: ArucoPrintablePdfOptions = {}): Blob {
  const dictionaryName = options.dictionaryName ?? DEFAULT_ARUCO_DICTIONARY;
  const includeP3P4 = options.includeP3P4 ?? false;
  // En hoja Carta (215.9 mm de ancho) mantenemos un quiet-zone mínimo de 15 mm por lado -> tope imprimible 185 mm
  const requestedCm = clampArucoMarkerSizeCm(options.markerSizeCm ?? DEFAULT_ARUCO_MARKER_SIZE_CM);
  const printableSizeMm = Math.min(185, Math.max(100, requestedCm * 10));
  const printableSizeCm = Number((printableSizeMm / 10).toFixed(1));

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'letter', // 215.9 x 279.4 mm
  });

  const pageW = doc.internal.pageSize.getWidth(); // 215.9 mm
  const pageH = doc.internal.pageSize.getHeight(); // 279.4 mm
  const sheets = includeP3P4 ? DEFAULT_SHEETS : DEFAULT_SHEETS.slice(0, 2);

  sheets.forEach((sheet, pageIdx) => {
    if (pageIdx > 0) {
      doc.addPage('letter', 'portrait');
    }

    const matrix = getArucoMarkerMatrix(sheet.id, dictionaryName);

    // Fondo blanco puro (quiet-zone máximo)
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, pageW, pageH, 'F');

    // Posición centrada del cuadrado del marcador con amplio quiet-zone blanco superior/lateral
    const markerX = (pageW - printableSizeMm) * 0.5;
    const markerY = 44; // ~44 mm desde borde superior (> 25 mm quiet-zone bajo flecha superior)

    // Flecha discreta y clara FUERA del borde superior (dejando >= 16 mm de blanco puro sobre el marcador)
    const centerX = pageW * 0.5;
    const arrowTipY = 12;
    const arrowTailY = 23;
    doc.setDrawColor(55, 65, 81);
    doc.setFillColor(55, 65, 81);
    doc.setLineWidth(0.75);
    doc.line(centerX, arrowTailY, centerX, arrowTipY + 2.5);
    doc.triangle(
      centerX,
      arrowTipY,
      centerX - 3.2,
      arrowTipY + 4.8,
      centerX + 3.2,
      arrowTipY + 4.8,
      'F',
    );

    doc.setTextColor(31, 41, 55);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(sheet.arrowCaption, centerX, 28.5, { align: 'center' });

    if (options.plotName) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(107, 114, 128);
      doc.text(`Lote: ${options.plotName} · Diccionario: ${dictionaryName}`, centerX, 33.2, {
        align: 'center',
      });
    }

    // Dibujar el cuadrado negro exterior exacto y las celdas blancas internas (sin bordes grises)
    doc.setFillColor(0, 0, 0);
    doc.rect(markerX, markerY, printableSizeMm, printableSizeMm, 'F');

    const cellMm = printableSizeMm / matrix.gridSize;
    doc.setFillColor(255, 255, 255);
    for (let r = 0; r < matrix.gridSize; r++) {
      for (let c = 0; c < matrix.gridSize; c++) {
        if (matrix.cells[r][c] === 1) {
          // Pequeño ajuste de 0.08 mm evita líneas hairline en visores PDF
          doc.rect(
            markerX + c * cellMm - 0.04,
            markerY + r * cellMm - 0.04,
            cellMm + 0.08,
            cellMm + 0.08,
            'F',
          );
        }
      }
    }

    // Etiqueta técnica inferior (dejando amplio quiet-zone blanco debajo del marcador)
    const labelBaseY = markerY + printableSizeMm + 18;
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(
      `AGRO TERRAIN 3D · ${sheet.pointCode} (ID ${sheet.id}) · Lado exacto: ${printableSizeCm.toFixed(1)} cm · Imprimir al 100% (Sin ajustar a página)`,
      centerX,
      labelBaseY,
      { align: 'center' },
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(71, 85, 105);
    doc.text(`${sheet.roleTitle} — ${sheet.placementHint}`, centerX, labelBaseY + 5.5, {
      align: 'center',
    });

    // Regla física de verificación de 50 mm al pie para validar escala 100% de la impresora
    const rulerY = Math.min(pageH - 16, labelBaseY + 15);
    const rulerLenMm = 50;
    const rulerX0 = centerX - rulerLenMm * 0.5;
    const rulerX1 = centerX + rulerLenMm * 0.5;

    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.45);
    doc.line(rulerX0, rulerY, rulerX1, rulerY);
    for (let mm = 0; mm <= rulerLenMm; mm += 5) {
      const tickH = mm % 10 === 0 ? 3.2 : 1.8;
      doc.line(rulerX0 + mm, rulerY - tickH, rulerX0 + mm, rulerY + 0.6);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 23, 42);
    doc.text('0', rulerX0, rulerY + 4.2, { align: 'center' });
    doc.text('25 mm', centerX, rulerY + 4.2, { align: 'center' });
    doc.text('50 mm (5.0 cm)', rulerX1, rulerY + 4.2, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Regla de verificación: mide este segmento con una regla física; debe medir exactamente 5.0 cm.',
      centerX,
      rulerY + 8.5,
      { align: 'center' },
    );
  });

  return doc.output('blob');
}

/**
 * Genera y descarga/comparte el PDF imprimible de hojas ArUco vía `saveOrShareFile`.
 */
export async function exportArucoSheetsPdf(
  options: ArucoPrintablePdfOptions = {},
): Promise<{ mode: 'native-share' | 'web-download'; filename: string; uri?: string }> {
  const blob = generateArucoSheetsPdfBlob(options);
  const suffix = options.includeP3P4 ? 'P1-P2-P3-P4' : 'P1-P2';
  const filename = `AgroTerrain3D-Marcadores-ArUco-${suffix}.pdf`;
  const res = await saveOrShareFile(filename, blob, 'application/pdf');
  return { ...res, filename };
}
