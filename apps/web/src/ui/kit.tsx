import { X } from 'lucide-react';
import {
  useEffect,
  useRef,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ');

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'solid' | 'plain' | 'ghost' | 'danger';
  icon?: ReactNode;
};
export function Button({ variant = 'plain', icon, children, className, ...rest }: BtnProps) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        'inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors disabled:opacity-40',
        variant === 'solid' && 'bg-ink text-panel enabled:hover:opacity-85',
        variant === 'plain' && 'border border-line bg-panel enabled:hover:bg-sunk',
        variant === 'ghost' && 'enabled:hover:bg-sunk',
        variant === 'danger' && 'text-bad enabled:hover:bg-bad/10',
        className,
      )}
    >
      {icon}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  active,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      {...rest}
      className={cx(
        'inline-flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-35',
        active ? 'bg-ink text-panel' : 'enabled:hover:bg-sunk',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { id: T; label: string; icon?: ReactNode }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg bg-sunk p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={cx(
            'inline-flex min-h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium',
            value === o.id ? 'bg-panel shadow-sm' : 'text-soft hover:text-ink',
          )}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[13px] text-soft">{label}</span>
      {children}
    </label>
  );
}

export function Dialog({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    if (!el.open) el.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => (e.preventDefault(), onClose())}
      onPointerDown={(e) => e.target === ref.current && onClose()}
      className={cx(
        'm-auto max-h-[85dvh] w-[calc(100vw-24px)] overflow-hidden rounded-2xl bg-panel p-0 text-ink shadow-2xl backdrop:bg-black/45',
        wide ? 'max-w-2xl' : 'max-w-lg',
      )}
    >
      <div className="flex max-h-[85dvh] flex-col">
        <header className="flex items-center justify-between gap-3 px-5 pt-4 pb-2">
          <h2 className="text-lg font-semibold">{title}</h2>
          <IconButton label="Schließen" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </header>
        <div className="min-h-0 overflow-y-auto px-5 pb-5">{children}</div>
      </div>
    </dialog>
  );
}

/** Farben für Neues, Geändertes und Entferntes in der Vorschau */
export const MARK = { new: '#16a35a', changed: '#e08a00', gone: '#d92c3f' };

export const formatDate = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${Number(d)}.${Number(m)}.${y}`;
};

export const daysUntil = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const now = new Date();
  return Math.round(
    (Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5,
  );
};

export const dueText = (iso: string) => {
  const n = daysUntil(iso);
  if (n < -1) return `seit ${-n} Tagen überfällig`;
  if (n === -1) return 'seit gestern überfällig';
  if (n === 0) return 'heute fällig';
  if (n === 1) return 'morgen fällig';
  return `in ${n} Tagen`;
};

export const dueTone = (iso: string): 'bad' | 'warn' | 'ok' => {
  const n = daysUntil(iso);
  return n < 0 ? 'bad' : n <= 14 ? 'warn' : 'ok';
};
