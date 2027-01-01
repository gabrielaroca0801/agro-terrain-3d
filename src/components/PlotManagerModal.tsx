import { useRef, useState } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Globe,
  HardDrive,
  MapPin,
  Pencil,
  Plus,
  PlusCircle,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import type { StoredProject } from '../storage/projectDb';

export interface EngineeringExportHandlers {
  onExportPdf: () => void | Promise<void>;
  onExportDxf: () => void;
  onExportGeoJson: () => void;
  onExportKml: () => void;
  onExportCsv: () => void;
  onExportIcs: () => void;
  onExportJson: () => void;
  onImportJson: (file: File) => void;
  isExportingPdf?: boolean;
}

interface PlotManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  plots: StoredProject[];
  activePlotId: string | null;
  currentPlotName: string;
  autoSaveStatus: 'saved' | 'saving';
  onSaveOverwriteCurrent: () => void;
  onSaveAsNew: (name: string) => void;
  onNewPlot: () => void;
  onOpenPlot: (scenario: StoredProject) => void;
  onDuplicatePlot: (scenario: StoredProject) => void;
  onRenamePlot: (id: string, nextName: string) => void;
  onDeletePlot: (id: string) => void;
  exports: EngineeringExportHandlers;
}

export function PlotManagerModal({
  isOpen,
  onClose,
  plots,
  activePlotId,
  currentPlotName,
  autoSaveStatus,
  onSaveOverwriteCurrent,
  onSaveAsNew,
  onNewPlot,
  onOpenPlot,
  onDuplicatePlot,
  onRenamePlot,
  onDeletePlot,
  exports,
}: PlotManagerModalProps) {
  const { t, lang } = useI18n();
  const [newName, setNewName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newName.trim() || `${currentPlotName} (${plots.length + 1})`;
    onSaveAsNew(clean);
    setNewName('');
    setFeedback(t('pmSavedToast'));
  };

  return (
    <div
      className="fixed inset-0 z-[1350] flex items-center justify-center bg-black/45 p-3"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ui-modal flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg">
        {/* Encabezado */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-5 py-3">
          <div className="flex items-center gap-2.5">
            <HardDrive size={18} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('pmTitle')}</h2>
                <span className="inline-flex items-center gap-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                  <CheckCircle2 size={11} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
                  {autoSaveStatus === 'saving' ? t('savingOfflineBadge') : t('savedOfflineBadge')}
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">{t('pmSubtitle')}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                onNewPlot();
              }}
              className="ui-btn-touch inline-flex items-center gap-1 rounded-md border border-[var(--accent-primary)] bg-[var(--accent-primary)] px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-[var(--accent-primary-hover)]"
            >
              <PlusCircle size={14} strokeWidth={1.65} />
              <span>{t('pmNewPlot')}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar Gestor de Lotes"
              className="rounded-md p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
            >
              <X size={16} strokeWidth={1.65} />
            </button>
          </div>
        </div>

        {/* Barra de guardado rápido + guardar como nuevo escenario */}
        <div className="space-y-2.5 border-b border-slate-200 bg-emerald-50/40 px-5 py-3">
          <form onSubmit={handleCreate} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={t('pmSaveNewPlaceholder')}
              className="min-w-[180px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-emerald-800"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t('pmSaveAsNew')}</span>
            </button>
            {activePlotId && (
              <button
                type="button"
                onClick={() => {
                  onSaveOverwriteCurrent();
                  setFeedback(t('pmSavedToast'));
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-900 transition hover:bg-emerald-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{t('pmSaveCurrent')}</span>
              </button>
            )}
          </form>

          {feedback && (
            <p className="rounded-lg bg-emerald-100 px-2.5 py-1 text-[11px] font-semibold text-emerald-900">
              {feedback}
            </p>
          )}
        </div>

        {/* Lista de lotes guardados */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="space-y-2">
            {plots.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                {t('pmEmpty')}
              </p>
            ) : (
              plots.map((plot) => {
                const isActive = plot.id === activePlotId;
                const isRenaming = renamingId === plot.id;
                const dateLabel = new Date(plot.updatedAt).toLocaleDateString(
                  lang === 'en' ? 'en-US' : 'es-CO',
                  { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' },
                );

                return (
                  <div
                    key={plot.id}
                    className={`flex flex-col justify-between gap-2.5 rounded-xl border p-3 transition sm:flex-row sm:items-center ${
                      isActive
                        ? 'border-emerald-500 bg-emerald-50/50 ring-1 ring-emerald-500/25'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      {isRenaming ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            autoFocus
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && renameDraft.trim()) {
                                onRenamePlot(plot.id, renameDraft.trim());
                                setRenamingId(null);
                              } else if (e.key === 'Escape') {
                                setRenamingId(null);
                              }
                            }}
                            className="w-full rounded border border-emerald-500 bg-white px-2 py-1 text-xs font-bold text-slate-900 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (renameDraft.trim()) {
                                onRenamePlot(plot.id, renameDraft.trim());
                              }
                              setRenamingId(null);
                            }}
                            className="rounded bg-emerald-700 p-1 text-white hover:bg-emerald-800"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <p className="truncate text-xs font-extrabold text-slate-900 sm:text-sm">
                            {plot.name}
                          </p>
                          {isActive && (
                            <span className="shrink-0 rounded-full bg-emerald-700 px-2 py-0.5 text-[9.5px] font-bold text-white">
                              {t('pmActive')}
                            </span>
                          )}
                        </div>
                      )}

                      <p className="font-mono-tabular mt-1 text-[11px] text-slate-500">
                        {plot.meta.cropName} · {plot.meta.areaM2.toFixed(1)} m² ·{' '}
                        {plot.meta.vertexCount} pts · {plot.meta.activePlants} pl. ·{' '}
                        {plot.meta.totalPosts} pos. · <span className="text-slate-400">{dateLabel}</span>
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onOpenPlot(plot);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-emerald-800"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        <span>{t('pmOpen')}</span>
                      </button>
                      <button
                        type="button"
                        title={t('pmDuplicate')}
                        onClick={() => {
                          onDuplicatePlot(plot);
                          setFeedback(`${plot.name} — ${t('pmDuplicate')}`);
                        }}
                        className="rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title={t('pmRename')}
                        onClick={() => {
                          setRenamingId(plot.id);
                          setRenameDraft(plot.name);
                        }}
                        className="rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title={t('pmDelete')}
                        onClick={() => onDeletePlot(plot.id)}
                        className="rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Menú unificado: Exportar Ingeniería (PDF, DXF, GeoJSON, KML, CSV, ICS) + Respaldo JSON */}
          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-extrabold tracking-wide text-slate-800 uppercase">
                <Download className="h-3.5 w-3.5 text-emerald-700" />
                <span>{t('exportEngineering')}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={exports.onExportJson}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                >
                  <FileJson className="h-3.5 w-3.5 text-amber-700" />
                  <span>{t('exportProjectJson')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => jsonInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                >
                  <Upload className="h-3.5 w-3.5 text-teal-700" />
                  <span>{t('importProjectJson')}</span>
                </button>
                <input
                  ref={jsonInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      exports.onImportJson(file);
                      e.target.value = '';
                      onClose();
                    }
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <button
                type="button"
                disabled={exports.isExportingPdf}
                onClick={() => void exports.onExportPdf()}
                className="flex items-center gap-2 rounded-lg border border-red-200 bg-white px-2.5 py-2 text-left text-[11px] font-bold text-slate-800 transition hover:border-red-400 hover:bg-red-50/50 disabled:opacity-50"
              >
                <FileText className="h-4 w-4 shrink-0 text-red-600" />
                <span className="truncate">
                  {exports.isExportingPdf ? t('loading') : t('exportPdfTech')}
                </span>
              </button>

              <button
                type="button"
                onClick={exports.onExportDxf}
                className="flex items-center gap-2 rounded-lg border border-amber-200 bg-white px-2.5 py-2 text-left text-[11px] font-bold text-slate-800 transition hover:border-amber-400 hover:bg-amber-50/50"
              >
                <FileCode2 className="h-4 w-4 shrink-0 text-amber-700" />
                <span className="truncate">{t('exportDxfCad')}</span>
              </button>

              <button
                type="button"
                onClick={exports.onExportGeoJson}
                className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-white px-2.5 py-2 text-left text-[11px] font-bold text-slate-800 transition hover:border-emerald-400 hover:bg-emerald-50/50"
              >
                <Globe className="h-4 w-4 shrink-0 text-emerald-700" />
                <span className="truncate">{t('exportGeoJson')}</span>
              </button>

              <button
                type="button"
                onClick={exports.onExportKml}
                className="flex items-center gap-2 rounded-lg border border-sky-200 bg-white px-2.5 py-2 text-left text-[11px] font-bold text-slate-800 transition hover:border-sky-400 hover:bg-sky-50/50"
              >
                <MapPin className="h-4 w-4 shrink-0 text-sky-700" />
                <span className="truncate">{t('exportKmlEarth')}</span>
              </button>

              <button
                type="button"
                onClick={exports.onExportCsv}
                className="flex items-center gap-2 rounded-lg border border-teal-200 bg-white px-2.5 py-2 text-left text-[11px] font-bold text-slate-800 transition hover:border-teal-400 hover:bg-teal-50/50"
              >
                <FileSpreadsheet className="h-4 w-4 shrink-0 text-teal-700" />
                <span className="truncate">{t('exportCsvTable')}</span>
              </button>

              <button
                type="button"
                onClick={exports.onExportIcs}
                className="flex items-center gap-2 rounded-lg border border-purple-200 bg-white px-2.5 py-2 text-left text-[11px] font-bold text-slate-800 transition hover:border-purple-400 hover:bg-purple-50/50"
              >
                <Calendar className="h-4 w-4 shrink-0 text-purple-700" />
                <span className="truncate">{t('exportIcsCal')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
