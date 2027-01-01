import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Box,
  Calendar,
  Camera,
  ChevronDown,
  ClipboardList,
  CloudSun,
  Columns2,
  Contrast,
  Download,
  Droplets,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Globe,
  KeyRound,
  Map,
  MapPin,
  Moon,
  MoreHorizontal,
  Pentagon,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Sun,
  TrendingUp,
  WifiOff,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { useTheme, type AppTheme } from '../theme';
import type { EngineeringExportHandlers } from './PlotManagerModal';

export type SnapStepM = 0 | 0.1 | 0.5 | 1;
export type ViewMode = '2d' | 'split' | '3d' | 'staking' | 'ar';

interface HeaderBarProps {
  plotName: string;
  vertexCount: number;
  isSotaraExample: boolean;
  savedPlotsCount: number;
  autoSaveStatus?: 'saved' | 'saving';
  isOffline: boolean;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  onOpenPlotManager: () => void;
  onOpenApiKeys: () => void;
  onOpenDefineTerrain: () => void;
  onOpenFinance?: () => void;
  onOpenHydrologyClimate?: () => void;
  onOpenEngineering?: () => void;
  onToggleMobileSidebar?: () => void;
  isMobileSidebarOpen?: boolean;
  isFinanceOpen?: boolean;
  radarSlot?: ReactNode;
  climateSlot?: ReactNode;
  engineeringSlot?: ReactNode;
  financeSlot?: ReactNode;
  onLoadSotaraExample: () => void;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  showGrid: boolean;
  onToggleGrid: () => void;
  showDiagonals: boolean;
  onToggleDiagonals: () => void;
  showGpsReference: boolean;
  onToggleGpsReference: () => void;
  showPlants: boolean;
  onTogglePlants: () => void;
  showCanopies: boolean;
  onToggleCanopies: () => void;
  showStructure: boolean;
  onToggleStructure: () => void;
  snapStepM: SnapStepM;
  onChangeSnapStep: (step: SnapStepM) => void;
  onResetAll: () => void;
  onExportJson: () => void;
  engineeringExports?: EngineeringExportHandlers;
}

const THEME_META: Record<AppTheme, { label: string; shortLabel: string; icon: typeof Sun }> = {
  day: { label: 'Estudio Día (Piedra)', shortLabel: 'Día', icon: Sun },
  graphite: { label: 'Grafito Técnico', shortLabel: 'Grafito', icon: Moon },
  sunlight: { label: 'Sol Fuerte (Alto Contraste)', shortLabel: 'Sol', icon: Contrast },
};

/**
 * Isotipo geométrico minimalista en SVG (trazo monocromo cartográfico).
 */
function AgroTerrainMark() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      className="shrink-0 text-[var(--accent-primary)]"
    >
      <polygon
        points="10,2 18,6.5 18,13.5 10,18 2,13.5 2,6.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M5.5 11.2C7.4 9.6 12.6 9.6 14.5 11.2"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
      <path
        d="M7 13.8C8.5 12.7 11.5 12.7 13 13.8"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <circle cx="10" cy="6.6" r="1.3" fill="currentColor" />
    </svg>
  );
}

export function HeaderBar({
  plotName,
  vertexCount,
  isSotaraExample,
  savedPlotsCount,
  autoSaveStatus = 'saved',
  isOffline,
  canInstallPwa,
  onInstallPwa,
  onOpenPlotManager,
  onOpenApiKeys,
  onOpenDefineTerrain,
  onOpenFinance,
  onOpenHydrologyClimate,
  onOpenEngineering,
  onToggleMobileSidebar,
  isMobileSidebarOpen = false,
  isFinanceOpen = false,
  radarSlot,
  climateSlot,
  engineeringSlot,
  onLoadSotaraExample,
  viewMode,
  onChangeViewMode,
  onResetAll,
  onExportJson,
  engineeringExports,
}: HeaderBarProps) {
  const { lang, setLang, t } = useI18n();
  const { theme, setTheme } = useTheme();
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const themeMenuRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!exportMenuOpen && !themeMenuOpen && !moreMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (exportMenuOpen && exportMenuRef.current && !exportMenuRef.current.contains(target)) {
        setExportMenuOpen(false);
      }
      if (themeMenuOpen && themeMenuRef.current && !themeMenuRef.current.contains(target)) {
        setThemeMenuOpen(false);
      }
      if (moreMenuOpen && moreMenuRef.current && !moreMenuRef.current.contains(target)) {
        setMoreMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExportMenuOpen(false);
        setThemeMenuOpen(false);
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [exportMenuOpen, moreMenuOpen, themeMenuOpen]);

  const ThemeIcon = THEME_META[theme].icon;

  return (
    <header className="relative z-[1050] flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 print:hidden">
      {/* IZQUIERDA: Isotipo geométrico + Agro Terrain / Lote activo + estado offline */}
      <div className="flex min-w-0 items-center gap-2">
        <AgroTerrainMark />
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="hidden shrink-0 text-[13px] font-semibold tracking-tight text-[var(--text-primary)] sm:inline">
            Agro Terrain
          </span>
          <span className="hidden text-[var(--text-muted)] sm:inline">/</span>
          <button
            type="button"
            onClick={onOpenPlotManager}
            title={`${plotName} (${vertexCount} ${t('verticesLabel')}) — Abrir Mis Lotes`}
            className="max-w-[140px] truncate rounded px-1 py-0.5 text-[12.5px] font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] sm:max-w-[165px] sm:font-medium sm:text-[var(--text-secondary)] xl:max-w-[210px]"
          >
            {plotName}
          </button>
        </div>

        {/* Estado discreto Guardado / Offline */}
        <div
          className="hidden items-center gap-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] md:inline-flex"
          title={
            isOffline
              ? t('offlineMode')
              : autoSaveStatus === 'saving'
                ? t('savingOfflineBadge')
                : t('savedOfflineBadge')
          }
        >
          {isOffline ? (
            <>
              <WifiOff size={12} strokeWidth={1.65} className="text-[var(--accent-earth)]" />
              <span>Offline</span>
            </>
          ) : (
            <>
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{
                  backgroundColor:
                    autoSaveStatus === 'saving' ? 'var(--accent-earth)' : 'var(--accent-primary)',
                }}
              />
              <span className="hidden lg:inline">
                {autoSaveStatus === 'saving'
                  ? lang === 'en'
                    ? 'Saving'
                    : 'Guardando'
                  : lang === 'en'
                    ? 'Saved'
                    : 'Guardado'}
              </span>
            </>
          )}
        </div>
      </div>

      {/* CENTRO: Control segmentado clásico de vistas principales (en móvil vive en MobileBottomNav) */}
      <nav
        aria-label="Vistas principales"
        className="hidden shrink-0 items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 md:flex"
      >
        {(
          [
            { id: '2d', label: lang === 'en' ? '2D Plan' : 'Plano 2D', icon: Map },
            { id: 'split', label: '2D/3D', icon: Columns2 },
            { id: '3d', label: lang === 'en' ? '3D View' : 'Vista 3D', icon: Box },
            { id: 'staking', label: lang === 'en' ? 'Staking' : 'Replanteo', icon: ClipboardList },
          ] as const
        ).map(({ id, label, icon: Icon }) => {
          const active = viewMode === id && !isFinanceOpen;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onChangeViewMode(id)}
              className={`inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2 text-xs font-medium transition ${
                active
                  ? 'border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-semibold text-[var(--text-primary)] shadow-[var(--shadow-float)]'
                  : 'border border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon
                size={14}
                strokeWidth={1.65}
                className={active ? 'text-[var(--accent-primary)]' : 'opacity-75'}
              />
              <span className="hidden md:inline">{label}</span>
            </button>
          );
        })}

        {onOpenFinance && (
          <button
            type="button"
            onClick={onOpenFinance}
            title="Flujo de Caja (ROI 24m), Simulador de Crecimiento y Calendario Agronómico (.ics)"
            className={`inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2 text-xs font-medium transition ${
              isFinanceOpen
                ? 'border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-semibold text-[var(--text-primary)] shadow-[var(--shadow-float)]'
                : 'border border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <TrendingUp
              size={14}
              strokeWidth={1.65}
              className={isFinanceOpen ? 'text-[var(--accent-primary)]' : 'opacity-75'}
            />
            <span className="hidden md:inline">{lang === 'en' ? 'Finance' : 'Finanzas'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => onChangeViewMode('ar')}
          className={`inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2 text-xs font-medium transition ${
            viewMode === 'ar'
              ? 'border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-semibold text-[var(--text-primary)] shadow-[var(--shadow-float)]'
              : 'border border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Camera
            size={14}
            strokeWidth={1.65}
            className={viewMode === 'ar' ? 'text-[var(--accent-primary)]' : 'opacity-75'}
          />
          <span className="hidden lg:inline">{lang === 'en' ? 'AR Camera' : 'Cámara AR'}</span>
        </button>
      </nav>

      {/* DERECHA: Utilidades compactas (en móvil: Ajustes, Lotes y menú ⋯) */}
      <div className="flex shrink-0 items-center gap-1.5">
        {onToggleMobileSidebar && (
          <button
            type="button"
            onClick={onToggleMobileSidebar}
            title="Abrir ajustes del lote"
            className="ui-btn-touch inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs font-medium transition lg:hidden"
            style={
              isMobileSidebarOpen
                ? {
                    borderColor: 'var(--accent-primary)',
                    backgroundColor: 'var(--accent-primary-tint)',
                    color: 'var(--accent-primary)',
                  }
                : {
                    borderColor: 'var(--border-hairline)',
                    backgroundColor: 'var(--bg-surface)',
                    color: 'var(--text-primary)',
                  }
            }
          >
            <SlidersHorizontal size={14} strokeWidth={1.65} />
            <span>{lang === 'en' ? 'Settings' : 'Ajustes'}</span>
          </button>
        )}

        <div className="hidden items-center gap-1.5 md:flex">
          {radarSlot}
          {climateSlot}
          <div className="hidden lg:block">{engineeringSlot}</div>
        </div>

        <button
          type="button"
          onClick={onOpenPlotManager}
          title={t('myPlots')}
          className="ui-btn-touch inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
        >
          <FolderKanban size={15} strokeWidth={1.65} className="text-[var(--text-secondary)]" />
          <span className="inline md:hidden xl:inline">{lang === 'en' ? 'Plots' : 'Lotes'}</span>
          <span className="font-data rounded bg-[var(--bg-subtle)] px-1 text-[10.5px] font-semibold text-[var(--text-secondary)]">
            {savedPlotsCount}
          </span>
        </button>

        {/* Menú unificado Exportar (visible en escritorio >= 768px; en móvil dentro de ⋯) */}
        <div ref={exportMenuRef} className="relative hidden md:block">
          <button
            type="button"
            onClick={() =>
              engineeringExports ? setExportMenuOpen((v) => !v) : onExportJson()
            }
            title={t('exportEngineering')}
            className="ui-btn-touch inline-flex h-8 items-center gap-1 rounded-md border border-[var(--accent-primary)] bg-[var(--accent-primary)] px-2.5 text-xs font-medium text-white transition hover:bg-[var(--accent-primary-hover)]"
          >
            <Download size={14} strokeWidth={1.65} />
            <span className="hidden lg:inline">{lang === 'en' ? 'Export' : 'Exportar'}</span>
            {engineeringExports && <ChevronDown size={13} strokeWidth={1.65} className="opacity-85" />}
          </button>

          {exportMenuOpen && engineeringExports && (
            <div className="ui-modal absolute right-0 z-[1250] mt-1.5 w-60 overflow-hidden rounded-lg p-1 text-xs">
              <button
                type="button"
                disabled={engineeringExports.isExportingPdf}
                onClick={() => {
                  setExportMenuOpen(false);
                  void engineeringExports.onExportPdf();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-50"
              >
                <FileText size={15} strokeWidth={1.65} className="text-[var(--accent-danger)]" />
                <span>
                  {engineeringExports.isExportingPdf ? t('loading') : t('exportPdfTech')}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportMenuOpen(false);
                  engineeringExports.onExportDxf();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
              >
                <FileCode2 size={15} strokeWidth={1.65} className="text-[var(--accent-earth)]" />
                <span>{t('exportDxfCad')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportMenuOpen(false);
                  engineeringExports.onExportGeoJson();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
              >
                <Globe size={15} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
                <span>{t('exportGeoJson')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportMenuOpen(false);
                  engineeringExports.onExportKml();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
              >
                <MapPin size={15} strokeWidth={1.65} className="text-[var(--accent-water)]" />
                <span>{t('exportKmlEarth')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportMenuOpen(false);
                  engineeringExports.onExportCsv();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
              >
                <FileSpreadsheet size={15} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
                <span>{t('exportCsvTable')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportMenuOpen(false);
                  engineeringExports.onExportIcs();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
              >
                <Calendar size={15} strokeWidth={1.65} className="text-[var(--text-secondary)]" />
                <span>{t('exportIcsCal')}</span>
              </button>
              <div className="my-1 h-px bg-[var(--border-hairline)]" />
              <button
                type="button"
                onClick={() => {
                  setExportMenuOpen(false);
                  engineeringExports.onExportJson();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <FileJson size={15} strokeWidth={1.65} className="text-[var(--accent-earth)]" />
                <span>{t('exportProjectJson')}</span>
              </button>
            </div>
          )}
        </div>

        {/* Selector de idioma ES / EN */}
        <button
          type="button"
          onClick={() => setLang(lang === 'es' ? 'en' : 'es')}
          title="Cambiar idioma (ES / EN)"
          className="font-data hidden h-8 items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] font-semibold uppercase text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] md:inline-flex"
        >
          {lang}
        </button>

        {/* Selector de tema (Día / Grafito / Sol Fuerte) — en móvil dentro de ⋯ */}
        <div ref={themeMenuRef} className="relative hidden md:block">
          <button
            type="button"
            onClick={() => setThemeMenuOpen((v) => !v)}
            title={`Tema activo: ${THEME_META[theme].label}`}
            className="ui-btn-touch inline-flex h-8 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <ThemeIcon size={15} strokeWidth={1.65} />
            <span className="hidden 2xl:inline">{THEME_META[theme].shortLabel}</span>
          </button>

          {themeMenuOpen && (
            <div className="ui-modal absolute right-0 z-[1250] mt-1.5 w-52 overflow-hidden rounded-lg p-1 text-xs">
              {(['day', 'graphite', 'sunlight'] as AppTheme[]).map((id) => {
                const Meta = THEME_META[id];
                const Icon = Meta.icon;
                const active = theme === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setTheme(id);
                      setThemeMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left transition ${
                      active
                        ? 'bg-[var(--accent-primary-tint)] font-semibold text-[var(--accent-primary)]'
                        : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Icon size={14} strokeWidth={1.65} />
                      <span>{Meta.label}</span>
                    </span>
                    {active && (
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: 'var(--accent-primary)' }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Menú compacto de herramientas secundarias (sin desbordar la barra h-12) */}
        <div ref={moreMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setMoreMenuOpen((v) => !v)}
            title="Más herramientas (Definir terreno, API Keys, Restaurar)"
            aria-label="Más herramientas"
            className="ui-btn-touch inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <MoreHorizontal size={16} strokeWidth={1.65} />
          </button>

          {moreMenuOpen && (
            <div className="ui-modal absolute right-0 z-[1250] mt-1.5 max-h-[78dvh] w-64 overflow-y-auto rounded-lg p-1 text-xs">
              {/* Accesos rápidos móviles: Radar, Clima, Riego y Exportación */}
              {radarSlot && (
                <div className="px-2 py-1.5 md:hidden">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold text-[var(--text-muted)] uppercase">
                      Radar cobertura
                    </span>
                    {radarSlot}
                  </div>
                </div>
              )}

              {onOpenHydrologyClimate && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onOpenHydrologyClimate();
                  }}
                  className="flex min-h-[40px] w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] md:hidden"
                >
                  <CloudSun size={15} strokeWidth={1.65} className="text-[var(--accent-water)]" />
                  <span>Hidrología y Clima</span>
                </button>
              )}

              {onOpenEngineering && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onOpenEngineering();
                  }}
                  className="flex min-h-[40px] w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] md:hidden"
                >
                  <Droplets size={15} strokeWidth={1.65} className="text-[var(--accent-water)]" />
                  <span>Riego e Ingeniería</span>
                </button>
              )}

              {engineeringExports && (
                <div className="md:hidden">
                  <div className="my-1 h-px bg-[var(--border-hairline)]" />
                  <p className="px-2.5 py-1 text-[10px] font-semibold text-[var(--text-muted)] uppercase">
                    Exportar Ingeniería
                  </p>
                  <button
                    type="button"
                    disabled={engineeringExports.isExportingPdf}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void engineeringExports.onExportPdf();
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
                  >
                    <FileText size={15} strokeWidth={1.65} className="text-[var(--accent-danger)]" />
                    <span>{t('exportPdfTech')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      engineeringExports.onExportDxf();
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <FileCode2 size={15} strokeWidth={1.65} className="text-[var(--accent-earth)]" />
                    <span>{t('exportDxfCad')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      engineeringExports.onExportGeoJson();
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <Globe size={15} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
                    <span>{t('exportGeoJson')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      engineeringExports.onExportCsv();
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <FileSpreadsheet size={15} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
                    <span>{t('exportCsvTable')}</span>
                  </button>
                  <div className="my-1 h-px bg-[var(--border-hairline)]" />
                </div>
              )}

              {/* Selector de tema rápido en móvil */}
              <div className="px-2 py-1.5 md:hidden">
                <p className="mb-1 text-[10px] font-semibold text-[var(--text-muted)] uppercase">
                  Tema visual
                </p>
                <div className="grid grid-cols-3 gap-1">
                  {(['day', 'graphite', 'sunlight'] as AppTheme[]).map((id) => {
                    const Meta = THEME_META[id];
                    const active = theme === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setTheme(id)}
                        className="rounded border px-1.5 py-1.5 text-[10.5px] font-medium"
                        style={
                          active
                            ? {
                                borderColor: 'var(--accent-primary)',
                                backgroundColor: 'var(--accent-primary-tint)',
                                color: 'var(--accent-primary)',
                              }
                            : {
                                borderColor: 'var(--border-hairline)',
                                backgroundColor: 'var(--bg-surface)',
                                color: 'var(--text-secondary)',
                              }
                        }
                      >
                        {Meta.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onOpenDefineTerrain();
                }}
                className="flex min-h-[38px] w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
              >
                <Pentagon size={15} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
                <span>{t('defineTerrain')}</span>
              </button>

              {!isSotaraExample && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onLoadSotaraExample();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
                >
                  <MapPin size={15} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
                  <span>{t('sotaraExample')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onOpenApiKeys();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
              >
                <KeyRound size={15} strokeWidth={1.65} className="text-[var(--accent-earth)]" />
                <span>API Keys ($0)</span>
              </button>

              {canInstallPwa && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onInstallPwa();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
                >
                  <Smartphone size={15} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
                  <span>{t('installApp')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setLang(lang === 'es' ? 'en' : 'es');
                  setMoreMenuOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] md:hidden"
              >
                <Globe size={15} strokeWidth={1.65} className="text-[var(--text-secondary)]" />
                <span>Idioma: {lang.toUpperCase()}</span>
              </button>

              <div className="my-1 h-px bg-[var(--border-hairline)]" />

              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onResetAll();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left font-medium text-[var(--accent-danger)] transition hover:bg-[var(--accent-danger-tint)]"
              >
                <RotateCcw size={15} strokeWidth={1.65} />
                <span>{t('reset')}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
