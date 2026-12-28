import React from 'react';
import { Input } from './input';
import { Switch } from './switch';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from './select';
import { cn } from './cn';

/**
 * dock 业务表单基元：数值行 / 开关行 / 下拉行 / 分组标题 / 说明文字。
 * 数值行失焦或 Enter 提交，解析为 number 后按 min/max 裁剪，再回调 store。
 */

interface NumRowProps {
  label: string;
  value: number;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  onChange: (v: number) => void;
}

export function NumRow({ label, value, unit, min, max, disabled, onChange }: NumRowProps): React.ReactElement {
  const [txt, setTxt] = React.useState(String(value));
  React.useEffect(() => {
    setTxt(String(value));
  }, [value]);

  const commit = (): void => {
    let v = Number(txt);
    if (!Number.isFinite(v)) {
      setTxt(String(value));
      return;
    }
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
 onChange(Math.round(v * 100) / 100);
  };

  return (
    <label className="dp-row">
      <span className="dp-lbl">{label}</span>
      <span className="dp-num-box">
        <Input
          className="dp-field"
          inputMode="decimal"
          value={txt}
          disabled={disabled}
          onChange={(e) => setTxt(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
          }}
        />
        {unit ? <em className="dp-unit">{unit}</em> : null}
      </span>
    </label>
  );
}

interface ToggleRowProps {
  label: string;
  on: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}

export function ToggleRow({ label, on, disabled, onChange }: ToggleRowProps): React.ReactElement {
  return (
    <label className="dp-row">
      <span className="dp-lbl">{label}</span>
      <Switch checked={on} onCheckedChange={onChange} disabled={disabled} />
    </label>
  );
}

interface SelectRowProps<T extends string> {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  disabled?: boolean;
  onChange: (v: T) => void;
}

export function SelectRow<T extends string>({ label, value, options, disabled, onChange }: SelectRowProps<T>): React.ReactElement {
  return (
    <div className="dp-row">
      <span className="dp-lbl">{label}</span>
      <Select value={value} onValueChange={(v) => onChange(v as T)} disabled={disabled}>
        <SelectTrigger className="dp-field">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }): React.ReactElement {
  return <h3 className="dp-section-title">{children}</h3>;
}

export function FieldNote({ children, tone }: { children: React.ReactNode; tone?: 'ok' | 'bad' | 'warn' }): React.ReactElement {
  return <p className={cn('dp-note', tone === 'bad' && 'dp-note-bad', tone === 'warn' && 'dp-note-warn')}>{children}</p>;
}
