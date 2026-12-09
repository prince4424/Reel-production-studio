import clsx from 'clsx';
import { Loader2 } from 'lucide-react';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes, SelectHTMLAttributes } from 'react';

type Variant = 'primary' | 'ghost' | 'quiet' | 'danger';

export function Button({
  variant = 'ghost',
  busy,
  icon,
  className,
  children,
  disabled,
  size = 'md',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean; icon?: ReactNode; size?: 'sm' | 'md' }) {
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      className={clsx(
        'inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors disabled:opacity-45 disabled:cursor-not-allowed select-none',
        size === 'sm' ? 'h-8 px-2.5 text-[13px]' : 'h-10 px-3.5 text-sm',
        variant === 'primary' && 'bg-tungsten text-[#1a1206] hover:bg-[#f6b552] active:bg-tungsten-deep',
        variant === 'ghost' && 'border border-line bg-raised/60 text-paper hover:bg-raised',
        variant === 'quiet' && 'text-muted hover:text-paper hover:bg-raised/60',
        variant === 'danger' && 'border border-bad/40 text-bad hover:bg-bad/10',
        className,
      )}
    >
      {busy ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={clsx('block', className)}>
      <span className="mb-1.5 block text-[13px] text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted/80">{hint}</span>}
    </label>
  );
}

const inputCls =
  'w-full rounded-md border border-line bg-base px-3 text-[15px] text-paper placeholder:text-muted/60 focus:border-tungsten/70 focus:outline-none';

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={clsx(inputCls, 'h-10', props.className)} />;
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: React.Ref<HTMLTextAreaElement> }) {
  return <textarea {...props} className={clsx(inputCls, 'py-2.5 leading-relaxed', props.className)} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={clsx(inputCls, 'h-10 appearance-none', props.className)} />;
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format = (v) => v.toFixed(2),
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  return (
    <label className="block">
      <span className="mb-1 flex justify-between text-[13px] text-muted">
        <span>{label}</span>
        <span className="tc text-paper">{format(value)}</span>
      </span>
      <input
        type="range"
        className="w-full"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-start gap-3 text-left"
    >
      <span className={clsx('mt-0.5 h-6 w-10 shrink-0 rounded-full p-0.5 transition-colors', checked ? 'bg-tungsten' : 'bg-line')}>
        <span className={clsx('block size-5 rounded-full bg-paper transition-transform', checked && 'translate-x-4')} />
      </span>
      <span>
        <span className="block text-sm">{label}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
    </button>
  );
}

export function Notice({ tone = 'info', children, className }: { tone?: 'info' | 'error' | 'ok' | 'warn'; children: ReactNode; className?: string }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : undefined}
      className={clsx(
        'rounded-md border-l-2 px-3 py-2 text-sm',
        tone === 'info' && 'border-voice bg-voice/8 text-paper/90',
        tone === 'error' && 'border-bad bg-bad/10 text-paper',
        tone === 'ok' && 'border-ok bg-ok/10 text-paper',
        tone === 'warn' && 'border-tungsten bg-tungsten/10 text-paper',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={clsx('rounded-lg border border-line bg-panel', className)}>{children}</section>;
}

export function Progress({ value }: { value: number }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
      <div className="h-full bg-tungsten transition-[width]" style={{ width: `${Math.round(value * 100)}%` }} />
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={clsx('size-4 animate-spin text-muted', className)} />;
}
