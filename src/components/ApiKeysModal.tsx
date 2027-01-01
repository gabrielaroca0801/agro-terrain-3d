import { useEffect, useState } from 'react';
import { Check, Eye, EyeOff, KeyRound, ShieldCheck, Trash2, X } from 'lucide-react';
import {
  clearUserApiKey,
  getApiKeyStatus,
  hasEnvApiKey,
  setUserApiKey,
  type ApiKeyStatus,
  type ElevationApiService,
} from '../geo';

interface ApiKeysModalProps {
  isOpen: boolean;
  onClose: () => void;
  onKeysChanged: () => void;
}

const SERVICE_META: {
  id: ElevationApiService;
  title: string;
  subtitle: string;
  envVar: string;
  docsHint: string;
}[] = [
  {
    id: 'maptiler',
    title: 'MapTiler Terrain-RGB v2',
    subtitle: 'Plan gratuito ($0) · Relieve 30 m / 5 m de alta precisión',
    envVar: 'VITE_MAPTILER_KEY',
    docsHint: 'maptiler.com/cloud (Free tier)',
  },
  {
    id: 'opentopography',
    title: 'OpenTopography DEM',
    subtitle: 'Plan gratuito ($0) · Preparado para Bloque 2 (COP30 / SRTM / LiDAR)',
    envVar: 'VITE_OPENTOPO_KEY',
    docsHint: 'portal.opentopography.org (MyOpenTopo API Key)',
  },
];

function StatusBadge({ status }: { status: ApiKeyStatus }) {
  if (status === 'byok') {
    return (
      <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-900 ring-1 ring-sky-300">
        Activa vía clave propia
      </span>
    );
  }
  if (status === 'env') {
    return (
      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900 ring-1 ring-emerald-300">
        Activa vía .env.local
      </span>
    );
  }
  return (
    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600 ring-1 ring-slate-200">
      Sin configurar
    </span>
  );
}

export function ApiKeysModal({ isOpen, onClose, onKeysChanged }: ApiKeysModalProps) {
  const [statuses, setStatuses] = useState<Record<ElevationApiService, ApiKeyStatus>>({
    maptiler: 'missing',
    opentopography: 'missing',
  });
  const [drafts, setDrafts] = useState<Record<ElevationApiService, string>>({
    maptiler: '',
    opentopography: '',
  });
  const [visible, setVisible] = useState<Record<ElevationApiService, boolean>>({
    maptiler: false,
    opentopography: false,
  });
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const refreshStatuses = () => {
    setStatuses({
      maptiler: getApiKeyStatus('maptiler'),
      opentopography: getApiKeyStatus('opentopography'),
    });
  };

  useEffect(() => {
    if (isOpen) {
      refreshStatuses();
      setSavedNotice(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSave = (service: ElevationApiService) => {
    const val = drafts[service].trim();
    if (!val) return;
    setUserApiKey(service, val);
    setDrafts((prev) => ({ ...prev, [service]: '' }));
    refreshStatuses();
    onKeysChanged();
    setSavedNotice(
      service === 'maptiler'
        ? 'Clave propia de MapTiler guardada en tu navegador (localStorage).'
        : 'Clave propia de OpenTopography guardada en tu navegador (localStorage).',
    );
  };

  const handleClear = (service: ElevationApiService) => {
    clearUserApiKey(service);
    refreshStatuses();
    onKeysChanged();
    const hasEnv = hasEnvApiKey(service);
    setSavedNotice(
      hasEnv
        ? 'Clave propia eliminada. Se restauró la clave configurada en .env.local.'
        : 'Clave propia eliminada de este navegador.',
    );
  };

  return (
    <div className="fixed inset-0 z-[1300] flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-xs">
      <div className="flex w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-amber-300">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900 sm:text-base">
                API Keys Topográficas ($0 · BYOK)
              </h2>
              <p className="text-xs text-slate-500">
                Conecta tu propia clave gratuita de MapTiler u OpenTopography.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar configuración de API Keys"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-3.5 p-5">
          {SERVICE_META.map((svc) => {
            const status = statuses[svc.id];
            const isShown = visible[svc.id];
            return (
              <div
                key={svc.id}
                className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-extrabold text-slate-900">{svc.title}</p>
                    <p className="text-[11px] text-slate-500">{svc.subtitle}</p>
                  </div>
                  <StatusBadge status={status} />
                </div>

                <div className="mt-2.5 flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <input
                      type={isShown ? 'text' : 'password'}
                      autoComplete="off"
                      spellCheck={false}
                      value={drafts[svc.id]}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [svc.id]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSave(svc.id);
                        }
                      }}
                      placeholder={`Pegar clave propia (${svc.docsHint})...`}
                      className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-8 pl-2.5 font-mono-tabular text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setVisible((prev) => ({ ...prev, [svc.id]: !prev[svc.id] }))
                      }
                      aria-label={isShown ? 'Ocultar clave' : 'Mostrar clave'}
                      className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    >
                      {isShown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={!drafts[svc.id].trim()}
                    onClick={() => handleSave(svc.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-emerald-800 disabled:opacity-45"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Guardar</span>
                  </button>

                  {status === 'byok' && (
                    <button
                      type="button"
                      onClick={() => handleClear(svc.id)}
                      title="Borrar clave propia del navegador"
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-bold text-red-700 transition hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Borrar</span>
                    </button>
                  )}
                </div>

                <p className="mt-1.5 text-[10.5px] text-slate-500">
                  Respaldo por entorno: <code className="rounded bg-slate-200/70 px-1">{svc.envVar}</code>{' '}
                  ({hasEnvApiKey(svc.id) ? 'detectada en .env.local' : 'no definida'}).
                </p>
              </div>
            );
          })}

          {savedNotice && (
            <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">
              {savedNotice}
            </p>
          )}

          {/* Nota de privacidad */}
          <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-white p-3 text-[11px] leading-snug text-slate-600">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
            <p>
              <strong>Privacidad local (BYOK):</strong> las claves gratuitas que pegues aquí se
              guardan únicamente en el <code className="rounded bg-slate-100 px-1">localStorage</code>{' '}
              de tu navegador y nunca se envían a servidores de terceros (solo se consultan
              directamente los tiles del proveedor que elijas). AWS Terrarium 30m funciona sin clave.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
