import { Box, Camera, ClipboardList, Map, TrendingUp } from 'lucide-react';
import { useI18n } from '../i18n';
import type { ViewMode } from './HeaderBar';

interface MobileBottomNavProps {
  viewMode: ViewMode;
  isFinanceOpen: boolean;
  onChangeViewMode: (mode: ViewMode) => void;
  onOpenFinance: () => void;
}

/**
 * Barra inferior ergonómica fija para pantallas móviles (< 768px).
 * Agrupa las 5 vistas principales (Mapa 2D, 3D, Replanteo, Finanzas, Cámara AR)
 * respetando env(safe-area-inset-bottom) y manteniendo intacta la vista de escritorio.
 */
export function MobileBottomNav({
  viewMode,
  isFinanceOpen,
  onChangeViewMode,
  onOpenFinance,
}: MobileBottomNavProps) {
  const { lang } = useI18n();

  // En Cámara AR la vista ocupa 100% de pantalla y tiene su botón propio de salida
  if (viewMode === 'ar') return null;

  const items = [
    {
      id: '2d',
      label: lang === 'en' ? '2D Map' : 'Mapa 2D',
      icon: Map,
      active: (viewMode === '2d' || viewMode === 'split') && !isFinanceOpen,
      onClick: () => onChangeViewMode('2d'),
    },
    {
      id: '3d',
      label: '3D',
      icon: Box,
      active: viewMode === '3d' && !isFinanceOpen,
      onClick: () => onChangeViewMode('3d'),
    },
    {
      id: 'staking',
      label: lang === 'en' ? 'Staking' : 'Replanteo',
      icon: ClipboardList,
      active: viewMode === 'staking' && !isFinanceOpen,
      onClick: () => onChangeViewMode('staking'),
    },
    {
      id: 'finance',
      label: lang === 'en' ? 'Finance' : 'Finanzas',
      icon: TrendingUp,
      active: isFinanceOpen,
      onClick: onOpenFinance,
    },
    {
      id: 'ar',
      label: lang === 'en' ? 'AR Cam' : 'Cámara AR',
      icon: Camera,
      active: false,
      onClick: () => onChangeViewMode('ar'),
    },
  ] as const;

  return (
    <nav
      aria-label="Navegación móvil"
      className="z-[1040] shrink-0 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] md:hidden print:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className="grid h-14 grid-cols-5">
        {items.map(({ id, label, icon: Icon, active, onClick }) => (
          <button
            key={id}
            type="button"
            onClick={onClick}
            className="flex flex-col items-center justify-center gap-0.5 px-1 transition"
            style={{
              color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
            }}
          >
            <Icon size={18} strokeWidth={active ? 2 : 1.65} />
            <span className={`truncate text-[10px] ${active ? 'font-semibold' : 'font-medium'}`}>
              {label}
            </span>
          </button>
        ))}
      </div>
    </nav>
  );
}
