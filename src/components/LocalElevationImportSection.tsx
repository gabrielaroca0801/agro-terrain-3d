import { useRef, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  Filter,
  Loader2,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  COMMON_CRS_OPTIONS,
  LIDAR_CRS_OPTIONS,
  type LidarCrsMode,
  type LocalGeoTiffMetadata,
  type LocalLidarMetadata,
} from '../geo';

export interface LocalImportUiState {
  kind: 'geotiff' | 'lidar';
  geoTiffMeta?: LocalGeoTiffMetadata;
  lidarMeta?: LocalLidarMetadata;
  crsSelection: string;
  lidarGroundOnly: boolean;
  lidarFilterOutliers: boolean;
}

interface LocalElevationImportSectionProps {
  localImport: LocalImportUiState | null;
  progress: { pct: number; stage: string } | null;
  isBusy: boolean;
  onImportFile: (file: File) => void;
  onChangeCrs: (crsCode: string) => void;
  onToggleLidarGroundOnly: (next: boolean) => void;
  onToggleLidarFilterOutliers: (next: boolean) => void;
  onClearLocalFile: () => void;
  onDownloadSampleXyz: () => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function LocalElevationImportSection({
  localImport,
  progress,
  isBusy,
  onImportFile,
  onChangeCrs,
  onToggleLidarGroundOnly,
  onToggleLidarFilterOutliers,
  onClearLocalFile,
  onDownloadSampleXyz,
}: LocalElevationImportSectionProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (file) {
      onImportFile(file);
    }
  };

  return (
    <div className="mt-2 space-y-2 rounded-xl border border-teal-200/90 bg-teal-50/45 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-extrabold tracking-wide text-teal-950 uppercase">
          Importar MDE / LiDAR Local (.tif · .las · .xyz)
        </span>
        <button
          type="button"
          onClick={onDownloadSampleXyz}
          title="Generar y descargar un archivo .xyz de prueba con suelo Clase 2 y árboles Clase 5 para este lote"
          className="inline-flex items-center gap-1 rounded bg-white px-1.5 py-0.5 text-[9.5px] font-bold text-teal-800 ring-1 ring-teal-200 transition hover:bg-teal-100"
        >
          <Download className="h-2.5 w-2.5" />
          <span>Descargar muestra .xyz para este lote</span>
        </button>
      </div>

      {/* Zona drag-and-drop + botón selector */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragOver(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-2.5 py-2.5 text-center transition ${
          isDragOver
            ? 'border-teal-600 bg-teal-100/70'
            : 'border-teal-300/90 bg-white/85 hover:border-teal-500'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".tif,.tiff,.las,.laz,.xyz,.csv,.txt"
          className="hidden"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="flex items-center gap-2">
          <Upload className="h-4 w-4 text-teal-700" />
          <span className="text-[10.5px] font-semibold text-slate-700">
            Arrastra un archivo <strong>.tif / .las / .xyz / .csv</strong>
          </span>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => fileInputRef.current?.click()}
            className="rounded-md bg-teal-700 px-2 py-1 text-[10.5px] font-bold text-white transition hover:bg-teal-800 disabled:opacity-50"
          >
            Seleccionar
          </button>
        </div>
        <p className="mt-1 text-[9.5px] text-slate-500">
          100% local en tu navegador (IGAC MAGNA-SIRGAS, OpenTopography, dron o iPhone LiDAR).
        </p>
      </div>

      {/* Barra de progreso durante parseo */}
      {progress && (
        <div className="space-y-1 rounded-lg bg-white p-2 ring-1 ring-teal-200">
          <div className="flex items-center justify-between text-[10px] font-bold text-teal-900">
            <span className="inline-flex items-center gap-1">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>{progress.stage}</span>
            </span>
            <span className="font-mono-tabular">{progress.pct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-teal-100">
            <div
              className="h-full rounded-full bg-teal-700 transition-all duration-150"
              style={{ width: `${Math.min(100, Math.max(5, progress.pct))}%` }}
            />
          </div>
        </div>
      )}

      {/* Tarjeta de resumen del archivo local cargado */}
      {localImport && (
        <div className="space-y-2 rounded-lg border border-teal-200 bg-white p-2.5 text-[10.5px]">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-teal-700" />
                <span className="truncate font-extrabold text-slate-900">
                  {localImport.kind === 'geotiff'
                    ? localImport.geoTiffMeta?.fileName
                    : localImport.lidarMeta?.fileName}
                </span>
                <span className="shrink-0 rounded-full bg-teal-100 px-1.5 py-0.2 text-[9px] font-bold text-teal-900 uppercase">
                  {localImport.kind === 'geotiff' ? 'GeoTIFF' : 'LiDAR'}
                </span>
              </div>
              <p className="font-mono-tabular mt-0.5 text-[10px] text-slate-500">
                {localImport.kind === 'geotiff' && localImport.geoTiffMeta
                  ? `${formatFileSize(localImport.geoTiffMeta.fileSizeBytes)} · ${localImport.geoTiffMeta.resolutionLabel} · Cobertura ${localImport.geoTiffMeta.validCoveragePct}%`
                  : localImport.lidarMeta
                    ? `${formatFileSize(localImport.lidarMeta.fileSizeBytes)} · ${localImport.lidarMeta.pointsUsed.toLocaleString()} / ${localImport.lidarMeta.totalPointsRead.toLocaleString()} pts · ${localImport.lidarMeta.densityPtsPerM2} pts/m²`
                    : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={onClearLocalFile}
              title="Quitar archivo local"
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-red-200 bg-red-50 px-1.5 py-1 text-[10px] font-bold text-red-700 hover:bg-red-100"
            >
              <Trash2 className="h-3 w-3" />
              <span>Quitar archivo</span>
            </button>
          </div>

          {/* Selector desplegable de CRS (permite override y re-aplicación inmediata) */}
          <div className="flex items-center gap-1.5">
            <span className="shrink-0 text-[10px] font-bold text-slate-600">CRS:</span>
            <select
              aria-label="Sistema de coordenadas CRS del archivo local"
              value={localImport.crsSelection}
              onChange={(e) => onChangeCrs(e.target.value as LidarCrsMode | string)}
              className="min-w-0 flex-1 rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-800"
            >
              {(localImport.kind === 'lidar' ? LIDAR_CRS_OPTIONS : COMMON_CRS_OPTIONS).map((o) => (
                <option key={o.code} value={o.code}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          {/* Filtros agronómicos específicos para nubes de puntos LiDAR */}
          {localImport.kind === 'lidar' && localImport.lidarMeta && (
            <div className="space-y-1.5 border-t border-slate-100 pt-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onToggleLidarGroundOnly(!localImport.lidarGroundOnly)}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-bold transition ${
                    localImport.lidarGroundOnly
                      ? 'border-emerald-600 bg-emerald-700 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Filter className="h-2.5 w-2.5" />
                  <span>Solo suelo (Clase 2)</span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleLidarFilterOutliers(!localImport.lidarFilterOutliers)}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-bold transition ${
                    localImport.lidarFilterOutliers
                      ? 'border-teal-600 bg-teal-700 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span>
                    Filtrar outliers
                    {localImport.lidarMeta.outliersRemoved > 0
                      ? ` (-${localImport.lidarMeta.outliersRemoved})`
                      : ''}
                  </span>
                </button>
              </div>
              <p className="text-[9.5px] text-slate-500">
                CRS activo: <strong>{localImport.lidarMeta.resolvedCrsLabel}</strong>
                {localImport.lidarMeta.lasVersion ? ` · LAS ${localImport.lidarMeta.lasVersion}` : ''}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
