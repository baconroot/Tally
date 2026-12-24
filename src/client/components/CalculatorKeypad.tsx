import { DeleteKey } from '@icon-park/react';

interface CalculatorKeypadProps {
  expression: string;
  onChange: (next: string) => void;
  onSubmit: () => void;
  onSubmitAndContinue?: () => void;
  submitting?: boolean;
  submitLabel?: string;
  accentColor?: string;
}

/**
 * Safely evaluates +, -, ×, ÷ arithmetic expressions with standard operator precedence
 * (no eval, pure deterministic tokenizer).
 */
export function evaluateExpression(expr: string): number {
  const normalized = expr.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/[^0-9.+\-*/]/g, '');
  if (!normalized) return 0;

  // Tokenize into numbers and operators
  const tokens: Array<number | string> = [];
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i];
    if ('+-*/'.includes(ch)) {
      if (tokens.length === 0 && (ch === '+' || ch === '-')) {
        // Unary sign on first number
        let j = i + 1;
        while (j < normalized.length && /[0-9.]/.test(normalized[j])) j++;
        const n = Number(normalized.slice(i, j));
        if (Number.isFinite(n)) tokens.push(n);
        i = j;
        continue;
      }
      tokens.push(ch);
      i++;
    } else {
      let j = i;
      while (j < normalized.length && /[0-9.]/.test(normalized[j])) j++;
      const n = Number(normalized.slice(i, j));
      if (Number.isFinite(n)) tokens.push(n);
      i = j;
    }
  }

  // Drop trailing operator
  while (tokens.length > 0 && typeof tokens[tokens.length - 1] === 'string') {
    tokens.pop();
  }
  if (tokens.length === 0) return 0;

  // Pass 1: * and /
  const pass1: Array<number | string> = [tokens[0]];
  for (let idx = 1; idx < tokens.length; idx += 2) {
    const op = tokens[idx];
    const rhs = Number(tokens[idx + 1]);
    if (!Number.isFinite(rhs)) continue;
    if (op === '*' || op === '/') {
      const lhs = Number(pass1.pop() ?? 0);
      const res = op === '*' ? lhs * rhs : rhs === 0 ? lhs : lhs / rhs;
      pass1.push(res);
    } else {
      pass1.push(op, rhs);
    }
  }

  // Pass 2: + and -
  let total = Number(pass1[0] ?? 0);
  for (let idx = 1; idx < pass1.length; idx += 2) {
    const op = pass1[idx];
    const rhs = Number(pass1[idx + 1]);
    if (!Number.isFinite(rhs)) continue;
    if (op === '+') total += rhs;
    else if (op === '-') total -= rhs;
  }

  return Math.max(0, Math.round(total * 100) / 100);
}

export function hasPendingOperator(expr: string): boolean {
  return /[+\-×÷*/]/.test(expr.slice(1));
}

/**
 * Exact iCost 4-column calculator keypad matching Image 3:
 *   1  2  3  [+ | ×]
 *   4  5  6  [- | ÷]
 *   7  8  9  保存再记
 *   .  0  ⌫  完成 (coral/green/blue)
 */
export function CalculatorKeypad({
  expression,
  onChange,
  onSubmit,
  onSubmitAndContinue,
  submitting = false,
  submitLabel = '完成',
  accentColor = '#DF6E5B',
}: CalculatorKeypadProps) {
  const pressDigit = (d: string) => {
    if (expression === '0' && d !== '.') {
      onChange(d);
      return;
    }
    if (d === '.') {
      const lastSeg = expression.split(/[+\-×÷]/).pop() || '';
      if (lastSeg.includes('.')) return;
      if (!lastSeg) {
        onChange(expression + '0.');
        return;
      }
    } else {
      const lastSeg = expression.split(/[+\-×÷]/).pop() || '';
      const dotIdx = lastSeg.indexOf('.');
      if (dotIdx !== -1 && lastSeg.length - dotIdx > 2) return;
      if (lastSeg.length >= 10) return;
    }
    onChange(expression + d);
  };

  const pressOperator = (op: '+' | '-' | '×' | '÷') => {
    if (!expression) return;
    if (/[+\-×÷.]$/.test(expression)) {
      onChange(expression.slice(0, -1) + op);
      return;
    }
    onChange(expression + op);
  };

  const pressBackspace = () => {
    if (!expression) return;
    onChange(expression.slice(0, -1));
  };

  const handleAction = () => {
    if (hasPendingOperator(expression)) {
      const val = evaluateExpression(expression);
      onChange(val > 0 ? String(val) : '');
      return;
    }
    onSubmit();
  };

  const needsEquals = hasPendingOperator(expression);

  const keyCls =
    'pressable num flex h-[48px] items-center justify-center rounded-[10px] bg-[var(--surface)] text-[20px] font-medium text-[var(--ink)] shadow-[0_1px_0_rgba(0,0,0,0.04)] hover:brightness-[0.98]';

  return (
    <div className="safe-bottom grid grid-cols-4 gap-2 bg-[var(--bg)] p-2.5">
      {/* Row 1 */}
      {['1', '2', '3'].map((d) => (
        <button key={d} type="button" className={keyCls} onClick={() => pressDigit(d)}>
          {d}
        </button>
      ))}
      <div className="grid h-[48px] grid-cols-2 overflow-hidden rounded-[10px] bg-[var(--surface)] shadow-[0_1px_0_rgba(0,0,0,0.04)]">
        <button
          type="button"
          onClick={() => pressOperator('+')}
          className="pressable flex items-center justify-center text-[19px] font-medium text-[var(--ink)] hover:bg-[var(--surface-2)]"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => pressOperator('×')}
          className="pressable flex items-center justify-center border-l border-[var(--border)]/70 text-[18px] font-medium text-[var(--ink)] hover:bg-[var(--surface-2)]"
        >
          ×
        </button>
      </div>

      {/* Row 2 */}
      {['4', '5', '6'].map((d) => (
        <button key={d} type="button" className={keyCls} onClick={() => pressDigit(d)}>
          {d}
        </button>
      ))}
      <div className="grid h-[48px] grid-cols-2 overflow-hidden rounded-[10px] bg-[var(--surface)] shadow-[0_1px_0_rgba(0,0,0,0.04)]">
        <button
          type="button"
          onClick={() => pressOperator('-')}
          className="pressable flex items-center justify-center text-[20px] font-medium text-[var(--ink)] hover:bg-[var(--surface-2)]"
        >
          −
        </button>
        <button
          type="button"
          onClick={() => pressOperator('÷')}
          className="pressable flex items-center justify-center border-l border-[var(--border)]/70 text-[19px] font-medium text-[var(--ink)] hover:bg-[var(--surface-2)]"
        >
          ÷
        </button>
      </div>

      {/* Row 3 */}
      {['7', '8', '9'].map((d) => (
        <button key={d} type="button" className={keyCls} onClick={() => pressDigit(d)}>
          {d}
        </button>
      ))}
      {onSubmitAndContinue ? (
        <button
          type="button"
          disabled={submitting}
          onClick={() => {
            if (needsEquals) {
              const val = evaluateExpression(expression);
              onChange(val > 0 ? String(val) : '');
            } else {
              onSubmitAndContinue();
            }
          }}
          className="pressable flex h-[48px] items-center justify-center rounded-[10px] bg-[var(--surface)] text-[14px] font-semibold text-[var(--ink)] shadow-[0_1px_0_rgba(0,0,0,0.04)] disabled:opacity-45"
        >
          保存再记
        </button>
      ) : (
        <button
          type="button"
          onClick={() => onChange('')}
          className="pressable flex h-[48px] items-center justify-center rounded-[10px] bg-[var(--surface)] text-[14px] font-medium text-[var(--ink-2)] shadow-[0_1px_0_rgba(0,0,0,0.04)]"
        >
          清空
        </button>
      )}

      {/* Row 4 */}
      <button type="button" className={keyCls} onClick={() => pressDigit('.')}>
        .
      </button>
      <button type="button" className={keyCls} onClick={() => pressDigit('0')}>
        0
      </button>
      <button type="button" aria-label="退格" className={keyCls} onClick={pressBackspace}>
        <DeleteKey theme="filled" size="21" fill="var(--ink)" />
      </button>
      <button
        type="button"
        disabled={submitting}
        onClick={handleAction}
        style={{ backgroundColor: accentColor, color: '#ffffff' }}
        className="pressable flex h-[48px] items-center justify-center rounded-[10px] text-[15.5px] font-semibold shadow-xs disabled:opacity-50"
      >
        {submitting ? '保存中…' : needsEquals ? '=' : submitLabel}
      </button>
    </div>
  );
}
