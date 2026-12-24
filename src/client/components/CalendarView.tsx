import { formatMoney, todayDateStr } from '@client/lib/format';
import { useOrg } from '@client/contexts/OrgContext';

interface CalendarViewProps {
  month: string; // YYYY-MM
  calendarData: Record<string, { expense_base_cents: number; income_base_cents: number; count: number }>;
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
}

const HEADERS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function CalendarView({
  month,
  calendarData,
  selectedDate,
  onSelectDate,
}: CalendarViewProps) {
  const { displayCurrency, toDisplayCents } = useOrg();
  const [y, m] = month.split('-').map(Number);
  const firstWeekday = new Date(y, m - 1, 1).getDay();
  const daysCount = new Date(y, m, 0).getDate();
  const prevMonthDays = new Date(y, m - 1, 0).getDate();
  const today = todayDateStr();

  const cells: Array<{ day: number; inMonth: boolean; dateKey: string | null }> = [];
  for (let i = firstWeekday - 1; i >= 0; i--) {
    cells.push({ day: prevMonthDays - i, inMonth: false, dateKey: null });
  }
  for (let d = 1; d <= daysCount; d++) {
    cells.push({
      day: d,
      inMonth: true,
      dateKey: `${month}-${String(d).padStart(2, '0')}`,
    });
  }
  const trailing = (7 - (cells.length % 7)) % 7;
  for (let d = 1; d <= trailing; d++) {
    cells.push({ day: d, inMonth: false, dateKey: null });
  }

  return (
    <div className="icost-card p-3">
      <div className="mb-1.5 grid grid-cols-7 text-center text-[11px] font-medium text-[var(--ink-2)]">
        {HEADERS.map((h) => (
          <div key={h} className="py-1">
            {h}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1.5">
        {cells.map((cell, idx) => {
          if (!cell.inMonth || !cell.dateKey) {
            return (
              <div
                key={`adj-${idx}`}
                className="flex h-[54px] flex-col items-center justify-center rounded-[8px] bg-[var(--surface-2)]/55 text-[var(--ink-3)]/45"
              >
                <span className="num text-[12px] font-medium">{cell.day}</span>
              </div>
            );
          }

          const info = calendarData[cell.dateKey];
          const isSelected = selectedDate === cell.dateKey;
          const isToday = today === cell.dateKey;
          const hasActivity = Boolean(
            info && (info.expense_base_cents > 0 || info.income_base_cents > 0)
          );

          return (
            <button
              key={cell.dateKey}
              type="button"
              onClick={() => onSelectDate(isSelected ? null : cell.dateKey)}
              className={`pressable flex h-[54px] flex-col items-center justify-center rounded-[8px] px-0.5 transition-colors ${
                isSelected
                  ? 'bg-[var(--brand-soft)] ring-1 ring-[var(--brand)]/40'
                  : 'bg-[var(--surface-2)] hover:bg-[var(--surface-3)]'
              }`}
            >
              <span
                className={`num text-[12.5px] leading-tight font-semibold ${
                  isSelected || isToday ? 'text-[var(--brand)]' : 'text-[var(--ink)]'
                }`}
              >
                {cell.day}
              </span>

              {hasActivity ? (
                <div className="mt-0.5 flex w-full flex-col items-center leading-[1.15]">
                  <span className="num max-w-full truncate text-[9px] font-medium text-[var(--icost-coral)]">
                    -
                    {formatMoney(toDisplayCents(info!.expense_base_cents), displayCurrency, {
                      showSymbol: false,
                      compact: true,
                    })}
                  </span>
                  <span className="num max-w-full truncate text-[9px] font-medium text-[var(--icost-green)]">
                    +
                    {formatMoney(toDisplayCents(info!.income_base_cents), displayCurrency, {
                      showSymbol: false,
                      compact: true,
                    })}
                  </span>
                </div>
              ) : (
                <span className="mt-0.5 text-[9px] leading-tight text-[var(--ink-3)]/65">
                  {isToday ? '今天' : '\u00A0'}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
