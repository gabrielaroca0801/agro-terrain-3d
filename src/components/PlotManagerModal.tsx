import { useState } from 'react';
import {
  Check,
  Copy,
  FolderOpen,
  HardDrive,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import type { StoredPlotScenario } from '../storage/plotStore';

interface PlotManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  plots: StoredPlotScenario[];
  activePlotId: string | null;
  currentPlotName: string;
  onSaveOverwriteCurrent: () => void;
  onSaveAsNew: (name: string) => void;
  onOpenPlot: (scenario: StoredPlotScenario) => void;
  onDuplicatePlot: (scenario: StoredPlotScenario) => void;
  onRenamePlot: (id: string, nextName: string) => void;
  onDeletePlot: (id: string) => void;
}

export function PlotManagerModal({
  isOpen,
  onClose,
  plots,
  activePlotId,
  currentPlotName,
  onSaveOverwriteCurrent,
  onSaveAsNew,
  onOpenPlot,
  onDuplicatePlot,
  onRenamePlot,
  onDeletePlot,
}: PlotManagerModalProps) {
  const { t, lang } = useI18n();
  const [newName, setNewName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newName.trim() || `${currentPlotName} (${plots.length + 1})`;
    onSaveAsNew(clean);
    setNewName('');
    setFeedback(t('pmSavedToast'));
  };

  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Encabezado */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-700 text-white">
              <HardDrive className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900 sm:text-base">{t('pmTitle')}</h2>
              <p className="text-xs text-slate-500">{t('pmSubtitle')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar Gestor de Lotes"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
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
        <div className="flex-1 space-y-2 overflow-y-auto p-5">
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
      </div>
    </div>
  );
}
