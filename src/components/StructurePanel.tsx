import { AlertTriangle, CheckCircle2, Construction, Layers, Scissors, ShieldAlert, Weight } from 'lucide-react';
import {
  CRITICAL_POST_LOAD_KG,
  CRITICAL_SPAN_LOAD_KG,
  RECOMMENDED_MAX_SPAN_M,
  type StructuralEngineeringReport,
  type StructureConfig,
  type TrellisStructureSummary,
} from '../structure';
import { useI18n } from '../i18n';

interface StructurePanelProps {
  config: StructureConfig;
  structure: TrellisStructureSummary;
  selectedPostId: string | null;
  onSelectPost: (postId: string | null) => void;
  onChangeConfig: (patch: Partial<StructureConfig>) => void;
  engineering?: StructuralEngineeringReport;
  onOpenEngineeringModal?: () => void;
}

const ROLE_LABELS = {
  corner: 'Esquinero',
  header: 'Cabecera de surco',
  perimeter: 'Perimetral',
  interior: 'Interno de soporte',
} as const;

export function StructurePanel({
  config,
  structure,
  selectedPostId,
  onSelectPost,
  onChangeConfig,
  engineering,
  onOpenEngineeringModal,
}: StructurePanelProps) {
  const { t } = useI18n();
  const { stats, alerts, posts } = structure;
  const selectedPost = posts.find((p) => p.id === selectedPostId) ?? null;

  return (
    <div className="space-y-4">
      {/* Alerta estructural de vanos o cargas críticas */}
      {stats.hasCriticalAlerts ? (
        <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-950">
          <div className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <div>
              <p className="font-bold text-red-900">
                Alerta estructural ({stats.criticalSpanCount} tramos · {stats.criticalPostCount}{' '}
                postes críticos)
              </p>
              <p className="mt-0.5 text-[11px] text-red-800">
                Tramos o postes en rojo superan el vano recomendado ({RECOMMENDED_MAX_SPAN_M} m) o
                carga crítica ({CRITICAL_SPAN_LOAD_KG} kg/tramo · {CRITICAL_POST_LOAD_KG} kg/poste).
                Se sugiere agregar poste intermedio o reducir el vano máximo.
              </p>
            </div>
          </div>

          <div className="mt-2 max-h-28 space-y-1 overflow-y-auto pr-1">
            {alerts.slice(0, 6).map((al) => (
              <div
                key={al.id}
                className="rounded-md bg-white/90 px-2 py-1 text-[10.5px] text-red-900 ring-1 ring-red-200"
              >
                <span className="font-semibold">{al.message}</span>{' '}
                <span className="text-red-700">{al.suggestion}</span>
              </div>
            ))}
            {alerts.length > 6 && (
              <p className="text-[10px] font-semibold text-red-700">
                + {alerts.length - 6} alertas adicionales resaltadas en rojo en 2D/3D.
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>
            Estructura dentro de rango: vano máx.{' '}
            <strong className="font-mono-tabular">{stats.maxSpanM.toFixed(2)} m</strong> · carga
            máx. poste{' '}
            <strong className="font-mono-tabular">{stats.maxPostLoadKg.toFixed(0)} kg</strong>.
          </span>
        </div>
      )}

      {/* Acceso rápido Ingeniería Avanzada (Catenaria, Viento y Corte FFD - Bloque 7) */}
      {engineering && onOpenEngineeringModal && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/55 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-extrabold text-amber-950">
              <Scissors className="h-3.5 w-3.5 text-amber-800" />
              <span>Catenaria, Viento y Corte de Varas</span>
            </div>
            {engineering.hasOverheadStructure && (
              <span
                className={`font-mono-tabular rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                  engineering.minSafetyFactor < 2.0
                    ? 'bg-red-600 text-white'
                    : 'bg-emerald-100 text-emerald-900'
                }`}
              >
                FS {engineering.minSafetyFactor.toFixed(2)}
              </span>
            )}
          </div>
          {engineering.hasOverheadStructure ? (
            <p className="font-mono-tabular mt-1 text-[11px] text-amber-950/90">
              Tmáx {engineering.maxTensionKgf.toFixed(0)} kgf · Flecha {engineering.maxSagCm.toFixed(1)} cm ·{' '}
              <strong>
                {engineering.cuttingStock.totalCommercialPoles} varas ({engineering.cuttingStock.stockLengthM.toFixed(1)}m)
              </strong>{' '}
              ({engineering.cuttingStock.wastePercent.toFixed(1)}% desp.)
            </p>
          ) : (
            <p className="mt-1 text-[11px] text-slate-600">{engineering.noStructureNotice}</p>
          )}
          <button
            type="button"
            onClick={onOpenEngineeringModal}
            className="mt-2 w-full rounded-lg bg-amber-700 px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-amber-800"
          >
            Abrir Ingeniería Avanzada y Despiece FFD
          </button>
        </div>
      )}

      {/* 1. Resumen estructural y lista rápida de materiales */}
      <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-bold tracking-wider text-slate-500 uppercase">
            {t('structureSummaryHeader')}
          </h2>
          <span className="font-mono-tabular rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 ring-1 ring-slate-200">
            Poste {(config.canopyHeightM + config.embedDepthM).toFixed(2)} m total
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-lg border border-amber-200/80 bg-white p-2 text-center">
            <p className="text-[10px] font-medium text-slate-500">Postes</p>
            <p className="font-mono-tabular text-lg font-bold text-amber-950">{stats.totalPosts}</p>
            <p className="text-[10px] text-slate-400">
              {stats.cornerPosts + stats.headerPosts} gruesos
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-2 text-center">
            <p className="text-[10px] font-medium text-slate-500">Tensores</p>
            <p className="font-mono-tabular text-lg font-bold text-slate-900">
              {stats.totalAnchors}
            </p>
            <p className="font-mono-tabular text-[10px] text-slate-400">
              {stats.guyWireTotalM.toFixed(0)} m cable
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-2 text-center">
            <p className="text-[10px] font-medium text-slate-500">Carga Total</p>
            <p className="font-mono-tabular text-lg font-bold text-emerald-900">
              {(stats.totalCanopyLoadKg / 1000).toFixed(2)}
            </p>
            <p className="text-[10px] text-slate-400">toneladas</p>
          </div>
        </div>

        {/* Desglose de postes y alambres */}
        <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-[11px]">
          <div className="flex items-center justify-between rounded-md bg-white px-2.5 py-1.5 ring-1 ring-slate-200/80">
            <span className="text-slate-500">Esquina + Cabecera</span>
            <span className="font-mono-tabular font-bold text-amber-950">
              {stats.cornerPosts} + {stats.headerPosts}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-md bg-white px-2.5 py-1.5 ring-1 ring-slate-200/80">
            <span className="text-slate-500">Perim. + Internos</span>
            <span className="font-mono-tabular font-bold text-slate-800">
              {stats.perimeterPosts} + {stats.interiorPosts}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-md bg-white px-2.5 py-1.5 ring-1 ring-slate-200/80">
            <span className="text-slate-500">Alambre Cal. 12</span>
            <span className="font-mono-tabular font-bold text-slate-800">
              {stats.primaryWireTotalM.toFixed(0)} m
            </span>
          </div>
          <div className="flex items-center justify-between rounded-md bg-white px-2.5 py-1.5 ring-1 ring-slate-200/80">
            <span className="text-slate-500">Malla Cal. 14/16</span>
            <span className="font-mono-tabular font-bold text-slate-800">
              {stats.secondaryWireTotalM.toFixed(0)} m
            </span>
          </div>
        </div>
      </section>

      {/* 2. Geometría de postes y vanos */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="mb-3 flex items-center gap-1.5">
          <Construction className="h-4 w-4 text-amber-800" />
          <h2 className="text-xs font-bold tracking-wider text-slate-700 uppercase">
            {t('postsGeoHeader')}
          </h2>
        </div>

        <div className="space-y-3">
          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">Postes perimetrales (máx.)</span>
              <span className="font-mono-tabular font-bold text-slate-900">
                {config.perimeterPostSpacingM.toFixed(1)} m
              </span>
            </div>
            <input
              type="range"
              aria-label="Separación máxima de postes perimetrales"
              min={4.0}
              max={6.0}
              step={0.2}
              value={config.perimeterPostSpacingM}
              onChange={(e) => onChangeConfig({ perimeterPostSpacingM: Number(e.target.value) })}
              className="mt-1 h-2 w-full cursor-pointer accent-amber-700"
            />
            <div className="font-mono-tabular flex justify-between text-[10px] text-slate-400">
              <span>4.0 m (rígido)</span>
              <span>5.0 m</span>
              <span>6.0 m</span>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">Vano máx. interno en surcos</span>
              <span
                className={`font-mono-tabular font-bold ${
                  config.interiorMaxSpanM > RECOMMENDED_MAX_SPAN_M
                    ? 'text-red-600'
                    : 'text-slate-900'
                }`}
              >
                {config.interiorMaxSpanM.toFixed(1)} m
              </span>
            </div>
            <input
              type="range"
              aria-label="Vano máximo entre postes internos"
              min={4.0}
              max={6.0}
              step={0.2}
              value={config.interiorMaxSpanM}
              onChange={(e) => onChangeConfig({ interiorMaxSpanM: Number(e.target.value) })}
              className="mt-1 h-2 w-full cursor-pointer accent-amber-700"
            />
            <div className="font-mono-tabular flex justify-between text-[10px] text-slate-400">
              <span>4.0 m</span>
              <span>5.0 m (rec.)</span>
              <span>6.0 m (límite)</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-2.5">
            <div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-700">Altura libre</span>
                <span className="font-mono-tabular font-bold text-emerald-800">
                  {config.canopyHeightM.toFixed(2)} m
                </span>
              </div>
              <input
                type="range"
                aria-label="Altura libre del techo"
                min={2.0}
                max={2.2}
                step={0.05}
                value={config.canopyHeightM}
                onChange={(e) => onChangeConfig({ canopyHeightM: Number(e.target.value) })}
                className="mt-1 h-2 w-full cursor-pointer accent-emerald-700"
              />
              <div className="font-mono-tabular flex justify-between text-[9.5px] text-slate-400">
                <span>2.00m</span>
                <span>2.20m</span>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-700">Enterrado</span>
                <span className="font-mono-tabular font-bold text-amber-900">
                  {config.embedDepthM.toFixed(2)} m
                </span>
              </div>
              <input
                type="range"
                aria-label="Profundidad de enterrado de postes"
                min={0.6}
                max={0.8}
                step={0.05}
                value={config.embedDepthM}
                onChange={(e) => onChangeConfig({ embedDepthM: Number(e.target.value) })}
                className="mt-1 h-2 w-full cursor-pointer accent-amber-800"
              />
              <div className="font-mono-tabular flex justify-between text-[9.5px] text-slate-400">
                <span>0.60m</span>
                <span>0.80m</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Simulación de carga (peso planta adulta + fruta mojada) */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="mb-2.5 flex items-center gap-1.5">
          <Weight className="h-4 w-4 text-emerald-700" />
          <h2 className="text-xs font-bold tracking-wider text-slate-700 uppercase">
            {t('loadSimHeader')}
          </h2>
        </div>

        <div>
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-700">Peso por planta adulta</span>
            <span className="font-mono-tabular rounded-md bg-slate-100 px-2 py-0.5 font-bold text-slate-900">
              {config.plantWeightKg} kg / planta
            </span>
          </div>
          <input
            type="range"
            aria-label="Peso estimado por planta adulta con fruta mojada"
            min={25}
            max={90}
            step={5}
            value={config.plantWeightKg}
            onChange={(e) => onChangeConfig({ plantWeightKg: Number(e.target.value) })}
            className="mt-1.5 h-2 w-full cursor-pointer accent-emerald-700"
          />
          <div className="font-mono-tabular mt-0.5 flex justify-between text-[10px] text-slate-400">
            <span>25 kg (joven)</span>
            <span>50 kg (estándar)</span>
            <span>90 kg (lluvia)</span>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-lg bg-slate-50 p-2 ring-1 ring-slate-200/80">
            <p className="text-[10px] text-slate-500">Máx. carga en poste</p>
            <p
              className={`font-mono-tabular text-sm font-bold ${
                stats.maxPostLoadKg > CRITICAL_POST_LOAD_KG ? 'text-red-600' : 'text-slate-900'
              }`}
            >
              {stats.maxPostLoadKg.toFixed(0)} kg
            </p>
            <p className="text-[9.5px] text-slate-400">Límite: {CRITICAL_POST_LOAD_KG} kg</p>
          </div>
          <div className="rounded-lg bg-slate-50 p-2 ring-1 ring-slate-200/80">
            <p className="text-[10px] text-slate-500">Máx. carga en tramo</p>
            <p
              className={`font-mono-tabular text-sm font-bold ${
                stats.maxSpanLoadKg > CRITICAL_SPAN_LOAD_KG ? 'text-red-600' : 'text-slate-900'
              }`}
            >
              {stats.maxSpanLoadKg.toFixed(0)} kg
            </p>
            <p className="text-[9.5px] text-slate-400">Límite: {CRITICAL_SPAN_LOAD_KG} kg</p>
          </div>
        </div>
      </section>

      {/* 4. Inspector de postes (área tributaria y carga individual) */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Layers className="h-4 w-4 text-amber-800" />
            <h2 className="text-xs font-bold tracking-wider text-slate-700 uppercase">
              Carga por Poste (Top {Math.min(8, posts.length)})
            </h2>
          </div>
          {selectedPost && (
            <button
              type="button"
              onClick={() => onSelectPost(null)}
              className="text-[10.5px] font-semibold text-slate-500 hover:text-slate-800"
            >
              Limpiar
            </button>
          )}
        </div>

        {selectedPost && (
          <div className="mb-2.5 rounded-lg border border-amber-300 bg-amber-50/60 p-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-mono-tabular font-bold text-amber-950">
                {selectedPost.id} · {ROLE_LABELS[selectedPost.role]}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  selectedPost.status === 'critical'
                    ? 'bg-red-100 text-red-700'
                    : selectedPost.status === 'warning'
                      ? 'bg-amber-200 text-amber-900'
                      : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {selectedPost.loadKg.toFixed(0)} kg
              </span>
            </div>
            <p className="font-mono-tabular mt-1 text-[10.5px] text-slate-600">
              Pos: ({selectedPost.pos.x.toFixed(2)}, {selectedPost.pos.y.toFixed(2)}) m · Área
              trib.: {selectedPost.tributaryAreaM2.toFixed(1)} m² · Ø{selectedPost.diameterCm} cm ·
              Largo {selectedPost.totalLengthM.toFixed(2)} m
            </p>
          </div>
        )}

        <div className="max-h-44 space-y-1 overflow-y-auto pr-1">
          {[...posts]
            .sort((a, b) => b.loadKg - a.loadKg)
            .slice(0, 8)
            .map((post) => {
              const isSel = selectedPostId === post.id;
              return (
                <button
                  key={post.id}
                  type="button"
                  onClick={() => onSelectPost(isSel ? null : post.id)}
                  className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition ${
                    isSel
                      ? 'border-amber-400 bg-amber-50'
                      : 'border-slate-100 bg-slate-50/70 hover:border-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${
                        post.status === 'critical'
                          ? 'bg-red-600'
                          : post.status === 'warning'
                            ? 'bg-amber-500'
                            : post.role === 'corner' || post.role === 'header'
                              ? 'bg-amber-950'
                              : 'bg-amber-700'
                      }`}
                    />
                    <span className="font-mono-tabular font-bold text-slate-800">{post.id}</span>
                    <span className="text-slate-500">{ROLE_LABELS[post.role]}</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono-tabular">
                    <span className="text-[10px] text-slate-400">
                      {post.tributaryAreaM2.toFixed(1)}m²
                    </span>
                    <span
                      className={`font-bold ${
                        post.status === 'critical'
                          ? 'text-red-600'
                          : post.status === 'warning'
                            ? 'text-amber-700'
                            : 'text-slate-800'
                      }`}
                    >
                      {post.loadKg.toFixed(0)} kg
                    </span>
                    {post.status === 'critical' && (
                      <AlertTriangle className="h-3.5 w-3.5 text-red-600" />
                    )}
                  </div>
                </button>
              );
            })}
        </div>
      </section>
    </div>
  );
}
