import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Eye,
  EyeOff,
  Plus,
  RotateCcw,
  Sliders,
  Sparkles,
  Sprout,
} from 'lucide-react';
import {
  BUILTIN_CROP_CATALOG,
  OVERLAP_WARNING_THRESHOLD_M,
  type CropProfile,
  type DensityPresetId,
  type PlantNode,
  type PlantingConfig,
  type PlantingLayoutResult,
  type SupportSystemType,
} from '../layout';
import { useI18n } from '../i18n';

interface PlantLayoutPanelProps {
  config: PlantingConfig;
  layout: PlantingLayoutResult;
  selectedPlant: PlantNode | null;
  customCrops: CropProfile[];
  onSelectCropProfile: (profile: CropProfile) => void;
  onAddCustomCrop: (profile: CropProfile) => void;
  onChangeConfig: (patch: Partial<PlantingConfig>) => void;
  onTogglePlantActive: (slotKey: string) => void;
  onNudgePlant: (slotKey: string, dxM: number, dyM: number) => void;
  onResetPlantOverride: (slotKey: string) => void;
  onResetAllOverrides: () => void;
}

const PRESET_CARDS: {
  id: DensityPresetId;
  title: string;
  subtitle: string;
}[] = [
  {
    id: 'optimal_3x3',
    title: 'Óptimo holgado',
    subtitle: '3.0 m × 3.0 m · Máx. aireación',
  },
  {
    id: 'target_35_40',
    title: 'Meta 35–40 plantas',
    subtitle: 'Auto 2.4–2.7 m / tresbolillo',
  },
  {
    id: 'custom',
    title: 'Personalizado',
    subtitle: 'Sliders libres + rotación',
  },
];

export function PlantLayoutPanel({
  config,
  layout,
  selectedPlant,
  customCrops,
  onSelectCropProfile,
  onAddCustomCrop,
  onChangeConfig,
  onTogglePlantActive,
  onNudgePlant,
  onResetPlantOverride,
  onResetAllOverrides,
}: PlantLayoutPanelProps) {
  const { t } = useI18n();
  const { stats, resolved } = layout;
  const hasManualEdits = stats.disabledCount > 0 || stats.movedCount > 0;
  const allCrops = [...BUILTIN_CROP_CATALOG, ...customCrops];

  const [showCustomCropForm, setShowCustomCropForm] = useState(false);
  const [newCropName, setNewCropName] = useState('');
  const [newCropPrefix, setNewCropPrefix] = useState('T');
  const [newCropSupport, setNewCropSupport] = useState<SupportSystemType>('espaldera');
  const [newCropPlantM, setNewCropPlantM] = useState('2.0');
  const [newCropRowM, setNewCropRowM] = useState('2.5');
  const [newCropWeightKg, setNewCropWeightKg] = useState('30');

  const handleCreateCustomCrop = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newCropName.trim();
    if (!cleanName) return;
    const plantM = Math.max(0.4, Number(newCropPlantM) || 2.0);
    const rowM = Math.max(0.5, Number(newCropRowM) || 2.5);
    const weightKg = newCropSupport === 'open_field' || newCropSupport === 'orchard_none'
      ? 0
      : Math.max(0, Number(newCropWeightKg) || 0);
    const canopyR = Number(Math.max(0.3, Math.min(2.2, Math.min(plantM, rowM) * 0.42)).toFixed(2));
    const profile: CropProfile = {
      id: `custom_${Date.now()}`,
      name: cleanName,
      shortName: cleanName.slice(0, 14),
      codePrefix: (newCropPrefix.trim().toUpperCase().slice(0, 2) || 'X'),
      supportSystem: newCropSupport,
      supportLabel:
        newCropSupport === 'trellis'
          ? 'Emparrado'
          : newCropSupport === 'espaldera'
            ? 'Espaldera'
            : 'Sin alambre',
      defaultPlantSpacingM: plantM,
      defaultRowSpacingM: rowM,
      defaultPattern: newCropSupport === 'orchard_none' ? 'staggered' : 'grid',
      defaultBorderMarginM: Math.min(1.5, Math.max(0.6, canopyR)),
      defaultWeightKg: weightKg,
      canopyRadiusM: canopyR,
      plantHeightM: newCropSupport === 'open_field' ? 1.0 : 2.0,
      overlapAlertThresholdM: Number((canopyR * 1.9).toFixed(2)),
      colorHex: '#0f766e',
      fruitColorHex: '#f59e0b',
      defaultSeedlingCostCop: 3000,
      isCustom: true,
    };
    onAddCustomCrop(profile);
    onSelectCropProfile(profile);
    setNewCropName('');
    setShowCustomCropForm(false);
  };

  return (
    <div className="space-y-4">
      {/* Alerta de solapamiento de copas (< 2.3 m) */}
      {stats.hasOverlapAlert ? (
        <div
          className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs ${
            stats.dangerPairCount > 0
              ? 'border-red-300 bg-red-50 text-red-900'
              : 'border-amber-300 bg-amber-50 text-amber-950'
          }`}
        >
          <AlertTriangle
            className={`mt-0.5 h-4 w-4 shrink-0 ${
              stats.dangerPairCount > 0 ? 'text-red-600' : 'text-amber-600'
            }`}
          />
          <div>
            <p className="font-bold">
              {stats.dangerPairCount > 0
                ? 'Riesgo alto de sombra y hongos'
                : 'Alerta de copas cercanas (< 2.3 m)'}
            </p>
            <p className="mt-0.5 leading-snug opacity-90">
              {layout.overlaps.length}{' '}
              {layout.overlaps.length === 1 ? 'par con' : 'pares con'} distancia &lt;{' '}
              {OVERLAP_WARNING_THRESHOLD_M.toFixed(1)} m (mín.{' '}
              <span className="font-mono-tabular font-bold">
                {(stats.minNeighborDistM ?? 0).toFixed(2)} m
              </span>
              ). Requiere poda estricta o desactivar alguna planta.
            </p>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>
            Aireación óptima: distancia mínima entre copas{' '}
            <strong className="font-mono-tabular">
              {stats.minNeighborDistM ? `${stats.minNeighborDistM.toFixed(2)} m` : '—'}
            </strong>{' '}
            (≥ 2.30 m).
          </span>
        </div>
      )}

      {/* 0. Catálogo de Cultivos Preconfigurados + Crear propio */}
      <section className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Sprout className="h-4 w-4 text-emerald-700" />
            <h2 className="text-xs font-bold tracking-wider text-emerald-950 uppercase">
              {t('cropCatalogHeader')}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setShowCustomCropForm((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2 py-0.5 text-[10.5px] font-bold text-emerald-900 hover:bg-emerald-100"
          >
            <Plus className="h-3 w-3" />
            <span>{showCustomCropForm ? '×' : t('createCustomCrop')}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-1.5">
          {allCrops.map((crop) => {
            const isSelected = (config.cropProfileId ?? 'maracuya') === crop.id;
            return (
              <button
                key={crop.id}
                type="button"
                onClick={() => onSelectCropProfile(crop)}
                className={`flex items-center justify-between rounded-lg border px-2.5 py-2 text-left transition ${
                  isSelected
                    ? 'border-emerald-600 bg-white ring-1 ring-emerald-500/40'
                    : 'border-slate-200/90 bg-white/80 hover:border-emerald-300 hover:bg-white'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono-tabular text-[10.5px] font-extrabold text-white"
                    style={{ backgroundColor: crop.colorHex }}
                  >
                    {crop.codePrefix}
                  </span>
                  <div>
                    <p className="text-xs font-bold text-slate-900">{crop.name}</p>
                    <p className="text-[10.5px] text-slate-500">
                      {crop.supportLabel} · {crop.defaultPlantSpacingM}×{crop.defaultRowSpacingM}m ·{' '}
                      {crop.defaultWeightKg > 0 ? `${crop.defaultWeightKg} kg` : 'Sin techo'}
                    </p>
                  </div>
                </div>
                <span
                  className={`h-3.5 w-3.5 shrink-0 rounded-full border-2 ${
                    isSelected
                      ? 'border-emerald-600 bg-emerald-600 shadow-[inset_0_0_0_2.5px_white]'
                      : 'border-slate-300'
                  }`}
                />
              </button>
            );
          })}
        </div>

        {showCustomCropForm && (
          <form
            onSubmit={handleCreateCustomCrop}
            className="mt-2.5 space-y-2 rounded-lg border border-emerald-200 bg-white p-2.5 text-xs"
          >
            <p className="text-[11px] font-bold text-emerald-950">Nuevo cultivo personalizado</p>
            <div className="grid grid-cols-3 gap-1.5">
              <input
                type="text"
                required
                placeholder="Ej. Lulo / Gulupa"
                value={newCropName}
                onChange={(e) => setNewCropName(e.target.value)}
                className="col-span-2 rounded border border-slate-200 px-2 py-1 text-xs"
              />
              <input
                type="text"
                maxLength={2}
                placeholder="Prefijo"
                value={newCropPrefix}
                onChange={(e) => setNewCropPrefix(e.target.value)}
                className="font-mono-tabular rounded border border-slate-200 px-2 py-1 text-center text-xs uppercase"
              />
            </div>

            <select
              aria-label="Tipo de estructura para cultivo propio"
              value={newCropSupport}
              onChange={(e) => setNewCropSupport(e.target.value as SupportSystemType)}
              className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium"
            >
              <option value="trellis">Emparrado completo (techado alambre)</option>
              <option value="espaldera">Espaldera por surco (sin techo)</option>
              <option value="open_field">Surcos sin estructura (campo abierto)</option>
              <option value="orchard_none">Frutales / Árboles (tresbolillo sin alambre)</option>
            </select>

            <div className="grid grid-cols-3 gap-1.5">
              <label className="text-[10px] text-slate-500">
                Planta (m)
                <input
                  type="number"
                  step="0.05"
                  min="0.4"
                  value={newCropPlantM}
                  onChange={(e) => setNewCropPlantM(e.target.value)}
                  className="font-mono-tabular mt-0.5 w-full rounded border border-slate-200 px-1.5 py-1 text-xs text-slate-900"
                />
              </label>
              <label className="text-[10px] text-slate-500">
                Surco (m)
                <input
                  type="number"
                  step="0.05"
                  min="0.5"
                  value={newCropRowM}
                  onChange={(e) => setNewCropRowM(e.target.value)}
                  className="font-mono-tabular mt-0.5 w-full rounded border border-slate-200 px-1.5 py-1 text-xs text-slate-900"
                />
              </label>
              <label className="text-[10px] text-slate-500">
                Peso (kg)
                <input
                  type="number"
                  step="5"
                  min="0"
                  disabled={newCropSupport === 'open_field' || newCropSupport === 'orchard_none'}
                  value={newCropWeightKg}
                  onChange={(e) => setNewCropWeightKg(e.target.value)}
                  className="font-mono-tabular mt-0.5 w-full rounded border border-slate-200 px-1.5 py-1 text-xs text-slate-900 disabled:opacity-45"
                />
              </label>
            </div>

            <button
              type="submit"
              className="w-full rounded-lg bg-emerald-700 py-1.5 text-xs font-bold text-white hover:bg-emerald-800"
            >
              Guardar y aplicar cultivo
            </button>
          </form>
        )}
      </section>

      {/* 1. Resumen de siembra */}
      <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-bold tracking-wider text-slate-500 uppercase">
            Resumen de Siembra
          </h2>
          <span className="font-mono-tabular rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 ring-1 ring-slate-200">
            {resolved.plantSpacingM.toFixed(2)}×{resolved.rowSpacingM.toFixed(2)}m ·{' '}
            {resolved.pattern === 'staggered' ? 'Tresbolillo' : 'Cuadrícula'}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-lg border border-emerald-200/80 bg-white p-2 text-center">
            <p className="text-[10px] font-medium text-slate-500">Activas</p>
            <p className="font-mono-tabular text-lg font-bold text-emerald-900">
              {stats.activeCount}
            </p>
            <p className="text-[10px] text-slate-400">{stats.totalRows} surcos</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-2 text-center">
            <p className="text-[10px] font-medium text-slate-500">Densidad</p>
            <p className="font-mono-tabular text-lg font-bold text-slate-900">
              {Math.round(stats.densityPlantsPerHa)}
            </p>
            <p className="text-[10px] text-slate-400">pl./ha</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-2 text-center">
            <p className="text-[10px] font-medium text-slate-500">Mín. vecina</p>
            <p
              className={`font-mono-tabular text-lg font-bold ${
                stats.dangerPairCount > 0
                  ? 'text-red-600'
                  : stats.warningPairCount > 0
                    ? 'text-amber-600'
                    : 'text-emerald-800'
              }`}
            >
              {stats.minNeighborDistM ? stats.minNeighborDistM.toFixed(2) : '—'}
            </p>
            <p className="text-[10px] text-slate-400">metros</p>
          </div>
        </div>

        {config.cropZoneMode === 'split_blocks' && (
          <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
            <div className="flex items-center justify-between rounded-md bg-emerald-50 px-2.5 py-1.5 ring-1 ring-emerald-200">
              <span className="font-semibold text-emerald-900">Maracuyá (M)</span>
              <span className="font-mono-tabular font-bold text-emerald-800">
                {stats.maracuyaCount} ({stats.maracuyaRows} s.)
              </span>
            </div>
            <div className="flex items-center justify-between rounded-md bg-purple-50 px-2.5 py-1.5 ring-1 ring-purple-200">
              <span className="font-semibold text-purple-900">Granadilla (G)</span>
              <span className="font-mono-tabular font-bold text-purple-800">
                {stats.granadillaCount} ({stats.granadillaRows} s.)
              </span>
            </div>
          </div>
        )}
      </section>

      {/* 2. Presets de densidad */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="mb-2.5 flex items-center gap-1.5">
          <Sparkles className="h-4 w-4 text-emerald-700" />
          <h2 className="text-xs font-bold tracking-wider text-slate-700 uppercase">
            {t('densityPresetHeader')}
          </h2>
        </div>

        <div className="space-y-1.5">
          {PRESET_CARDS.map((card) => {
            const active = config.preset === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => {
                  if (card.id === 'custom') {
                    // Al entrar a personalizado, arrancar desde los parámetros resueltos actuales
                    onChangeConfig({
                      preset: 'custom',
                      plantSpacingM: resolved.plantSpacingM,
                      rowSpacingM: resolved.rowSpacingM,
                      pattern: resolved.pattern,
                    });
                  } else {
                    onChangeConfig({ preset: card.id });
                  }
                }}
                className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left transition ${
                  active
                    ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500/30'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div>
                  <p
                    className={`text-xs font-bold ${
                      active ? 'text-emerald-950' : 'text-slate-800'
                    }`}
                  >
                    {card.title}
                  </p>
                  <p className="text-[11px] text-slate-500">{card.subtitle}</p>
                </div>
                <span
                  className={`h-4 w-4 rounded-full border-2 ${
                    active
                      ? 'border-emerald-600 bg-emerald-600 shadow-[inset_0_0_0_3px_white]'
                      : 'border-slate-300'
                  }`}
                />
              </button>
            );
          })}
        </div>

        {/* Margen perimetral siempre configurable */}
        <div className="mt-3.5 border-t border-slate-100 pt-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">Margen perimetral (paso y tensores)</span>
            <span className="font-mono-tabular font-bold text-emerald-800">
              {config.borderMarginM.toFixed(1)} m
            </span>
          </div>
          <input
            type="range"
            aria-label="Margen perimetral en metros"
            min={0.5}
            max={2.5}
            step={0.1}
            value={config.borderMarginM}
            onChange={(e) => onChangeConfig({ borderMarginM: Number(e.target.value) })}
            className="mt-1.5 h-2 w-full cursor-pointer accent-emerald-700"
          />
          <div className="font-mono-tabular mt-0.5 flex justify-between text-[10px] text-slate-400">
            <span>0.5 m</span>
            <span>1.2 m (rec.)</span>
            <span>2.5 m</span>
          </div>
        </div>

        {/* Controles detallados para modo Personalizado */}
        {config.preset === 'custom' && (
          <div className="mt-3.5 space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 uppercase">
              <Sliders className="h-3.5 w-3.5 text-emerald-700" />
              <span>Parámetros Personalizados</span>
            </div>

            {/* Patrón Cuadrícula vs Tresbolillo */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onChangeConfig({ pattern: 'grid' })}
                className={`rounded-md border px-2.5 py-1.5 text-xs font-semibold transition ${
                  config.pattern === 'grid'
                    ? 'border-emerald-600 bg-emerald-700 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                Cuadrícula
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeConfig({
                    pattern: 'staggered',
                    rowSpacingM: Number((config.plantSpacingM * 0.866).toFixed(2)),
                  })
                }
                className={`rounded-md border px-2.5 py-1.5 text-xs font-semibold transition ${
                  config.pattern === 'staggered'
                    ? 'border-emerald-600 bg-emerald-700 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                Tresbolillo (Δ)
              </button>
            </div>

            {/* Distancia entre plantas */}
            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">Distancia entre plantas</span>
                <span className="font-mono-tabular font-bold text-slate-900">
                  {config.plantSpacingM.toFixed(2)} m
                </span>
              </div>
              <input
                type="range"
                aria-label="Distancia entre plantas"
                min={1.8}
                max={4.5}
                step={0.05}
                value={config.plantSpacingM}
                onChange={(e) => onChangeConfig({ plantSpacingM: Number(e.target.value) })}
                className="mt-1 h-2 w-full cursor-pointer accent-emerald-700"
              />
            </div>

            {/* Distancia entre surcos */}
            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">Distancia entre surcos</span>
                <span className="font-mono-tabular font-bold text-slate-900">
                  {config.rowSpacingM.toFixed(2)} m
                </span>
              </div>
              <input
                type="range"
                aria-label="Distancia entre surcos"
                min={1.8}
                max={4.5}
                step={0.05}
                value={config.rowSpacingM}
                onChange={(e) => onChangeConfig({ rowSpacingM: Number(e.target.value) })}
                className="mt-1 h-2 w-full cursor-pointer accent-emerald-700"
              />
            </div>

            {/* Ángulo de rotación de surcos */}
            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">Rotación de surcos</span>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono-tabular font-bold text-slate-900">
                    {config.rowAngleDeg > 0 ? `+${config.rowAngleDeg}°` : `${config.rowAngleDeg}°`}
                  </span>
                  {config.rowAngleDeg !== 0 && (
                    <button
                      type="button"
                      onClick={() => onChangeConfig({ rowAngleDeg: 0 })}
                      className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-300"
                    >
                      0°
                    </button>
                  )}
                </div>
              </div>
              <input
                type="range"
                aria-label="Ángulo de rotación de surcos"
                min={-90}
                max={90}
                step={1}
                value={config.rowAngleDeg}
                onChange={(e) => onChangeConfig({ rowAngleDeg: Number(e.target.value) })}
                className="mt-1 h-2 w-full cursor-pointer accent-emerald-700"
              />
              <div className="font-mono-tabular mt-0.5 flex justify-between text-[10px] text-slate-400">
                <span>-90°</span>
                <span>0° (paralelo P1→P2)</span>
                <span>+90°</span>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 3. Selector de cultivo / zonas */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="mb-2.5 flex items-center gap-1.5">
          <Sprout className="h-4 w-4 text-emerald-700" />
          <h2 className="text-xs font-bold tracking-wider text-slate-700 uppercase">
            Cultivo y Bloques por Surco
          </h2>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              { id: 'maracuya_only', label: 'Maracuyá', colors: ['#1E5631'] },
              { id: 'granadilla_only', label: 'Granadilla', colors: ['#6B3FA0'] },
              { id: 'split_blocks', label: '2 Bloques', colors: ['#1E5631', '#6B3FA0'] },
            ] as const
          ).map((opt) => {
            const active = config.cropZoneMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeConfig({ cropZoneMode: opt.id })}
                className={`flex flex-col items-center gap-1 rounded-md border px-2 py-2 text-[11px] font-medium transition ${
                  active
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-tint)] font-semibold text-[var(--accent-primary)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <span className="inline-flex items-center gap-0.5">
                  {opt.colors.map((c) => (
                    <span
                      key={c}
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </span>
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        {config.cropZoneMode === 'split_blocks' && (
          <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-green-800">
                Maracuyá: {stats.maracuyaRows} surcos
              </span>
              <span className="font-semibold text-purple-800">
                Granadilla: {stats.granadillaRows} surcos
              </span>
            </div>
            <input
              type="range"
              aria-label="Proporción de surcos Maracuyá vs Granadilla"
              min={0.2}
              max={0.8}
              step={0.05}
              value={config.maracuyaRowRatio}
              onChange={(e) => onChangeConfig({ maracuyaRowRatio: Number(e.target.value) })}
              className="mt-1.5 h-2 w-full cursor-pointer accent-emerald-700"
            />
            <p className="mt-1 text-[10.5px] text-slate-500">
              Separación estricta por filas completas: nunca se mezclan ambas especies en el mismo
              surco.
            </p>
          </div>
        )}
      </section>

      {/* 4. Inspector de planta seleccionada (activar/desactivar y mover en cm) */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-bold tracking-wider text-slate-700 uppercase">
            Ajuste Manual en Campo
          </h2>
          {hasManualEdits && (
            <button
              type="button"
              onClick={onResetAllOverrides}
              className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[10.5px] font-semibold text-slate-700 transition hover:bg-slate-200"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Restaurar ({stats.disabledCount + stats.movedCount})</span>
            </button>
          )}
        </div>

        {selectedPlant ? (
          <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={`shrink-0 rounded-md px-2 py-0.5 font-mono-tabular text-xs font-bold text-white ${
                    !selectedPlant.active
                      ? 'bg-slate-400'
                      : selectedPlant.species === 'maracuya'
                        ? 'bg-green-600'
                        : 'bg-purple-600'
                  }`}
                >
                  {selectedPlant.code}
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-800">
                    {selectedPlant.species === 'maracuya' ? 'Maracuyá' : 'Granadilla'} · Surco{' '}
                    {selectedPlant.rowIndex + 1}
                  </p>
                  <p className="font-mono-tabular text-[10.5px] text-slate-500">
                    ({selectedPlant.pos.x.toFixed(2)}, {selectedPlant.pos.y.toFixed(2)}) m
                    {selectedPlant.isMoved ? ` · +${selectedPlant.manualShiftCm}cm` : ''}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onTogglePlantActive(selectedPlant.slotKey)}
                className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                  selectedPlant.active
                    ? 'border-slate-300 bg-white text-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                    : 'border-emerald-500 bg-emerald-600 text-white hover:bg-emerald-700'
                }`}
              >
                {selectedPlant.active ? (
                  <>
                    <EyeOff className="h-3.5 w-3.5" />
                    <span>Desactivar</span>
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5" />
                    <span>Reactivar</span>
                  </>
                )}
              </button>
            </div>

            {selectedPlant.active && selectedPlant.nearestNeighborDistM !== null && (
              <div className="flex items-center justify-between rounded-md bg-white px-2.5 py-1.5 text-[11px] ring-1 ring-slate-200/80">
                <span className="text-slate-500">Planta vecina más cercana</span>
                <span
                  className={`font-mono-tabular font-bold ${
                    selectedPlant.overlapSeverity === 'danger'
                      ? 'text-red-600'
                      : selectedPlant.overlapSeverity === 'warning'
                        ? 'text-amber-600'
                        : 'text-emerald-700'
                  }`}
                >
                  {selectedPlant.nearestNeighborDistM.toFixed(2)} m
                </span>
              </div>
            )}

            {/* Ajuste fino en centímetros (evitar piedra, tronco, encharcamiento) */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <div className="text-[10.5px] leading-tight text-slate-500">
                <p className="font-semibold text-slate-700">Mover ±10 cm</p>
                <p>O arrastra la planta en el plano 2D</p>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  title="Mover 10 cm izquierda (-X)"
                  onClick={() => onNudgePlant(selectedPlant.slotKey, -0.1, 0)}
                  className="rounded border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    title="Mover 10 cm arriba (-Y)"
                    onClick={() => onNudgePlant(selectedPlant.slotKey, 0, -0.1)}
                    className="rounded border border-slate-200 bg-white p-1 text-slate-700 hover:bg-slate-100"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Mover 10 cm abajo (+Y)"
                    onClick={() => onNudgePlant(selectedPlant.slotKey, 0, 0.1)}
                    className="rounded border border-slate-200 bg-white p-1 text-slate-700 hover:bg-slate-100"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  title="Mover 10 cm derecha (+X)"
                  onClick={() => onNudgePlant(selectedPlant.slotKey, 0.1, 0)}
                  className="rounded border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {(selectedPlant.isMoved || !selectedPlant.active) && (
              <button
                type="button"
                onClick={() => onResetPlantOverride(selectedPlant.slotKey)}
                className="w-full rounded-md border border-slate-200 bg-white py-1 text-[11px] font-medium text-slate-600 transition hover:bg-slate-100"
              >
                Restaurar posición y estado de {selectedPlant.code}
              </button>
            )}
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 p-3 text-[11px] leading-relaxed text-slate-500">
            Haz clic sobre cualquier planta (ej. <strong>M-01</strong>) en el plano 2D para
            activarla, desactivarla o desplazarla unos centímetros si hay una piedra, tronco o
            encharcamiento.
          </p>
        )}
      </section>
    </div>
  );
}
