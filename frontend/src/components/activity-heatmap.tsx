"use client";

import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import type { AnalyticsDailyPoint } from "@/types/api";

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function toLocalDateIso(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function ActivityHeatmap({
  dailySeries,
  selectedDate,
  onSelectDate,
}: {
  dailySeries: AnalyticsDailyPoint[];
  selectedDate?: string | null;
  onSelectDate?: (dateIso: string | null) => void;
}) {
  const now = useMemo(() => new Date(), []);
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();

  const [viewMode, setViewMode] = useState<"month" | "year">("month");
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedMonth, setSelectedMonth] = useState<number>(currentMonth);
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);

  const { byDate, minKnownDate } = useMemo(() => {
    const map = new Map<string, AnalyticsDailyPoint>();
    let minDate: string | null = null;
    for (const pt of dailySeries) {
      map.set(pt.date, pt);
      if (!minDate || pt.date < minDate) {
        minDate = pt.date;
      }
    }
    return { byDate: map, minKnownDate: minDate };
  }, [dailySeries]);

  const isCurrentMonth = selectedYear === currentYear && selectedMonth === currentMonth;
  const monthHeading = new Date(selectedYear, selectedMonth, 1).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });

  const monthData = useMemo(() => {
    const firstDay = new Date(selectedYear, selectedMonth, 1);
    const lastDay = new Date(selectedYear, selectedMonth + 1, 0);
    const todayMidnight = new Date(currentYear, currentMonth, now.getDate());
    const leadingBlanks = firstDay.getDay();

    const cells: Array<{
      key: string;
      date: string | null;
      dayNum: number | null;
      count: number;
      submissions: number;
      reflections: number;
      unavailable: boolean;
    }> = [];

    for (let i = 0; i < leadingBlanks; i++) {
      cells.push({
        key: `blank-${i}`,
        date: null,
        dayNum: null,
        count: 0,
        submissions: 0,
        reflections: 0,
        unavailable: false,
      });
    }

    let totalActions = 0;
    let activeDays = 0;

    for (let d = 1; d <= lastDay.getDate(); d++) {
      const dateObj = new Date(selectedYear, selectedMonth, d);
      const iso = toLocalDateIso(dateObj);
      const point = byDate.get(iso);
      const submissions = point?.submissions ?? 0;
      const reflections = point?.reflections ?? 0;
      const count = submissions + reflections;
      const inFuture = dateObj > todayMidnight;
      const beforeHistory = minKnownDate !== null ? iso < minKnownDate : true;
      const unavailable = inFuture || (count === 0 && beforeHistory);

      totalActions += count;
      if (count > 0) activeDays += 1;

      cells.push({
        key: iso,
        date: iso,
        dayNum: d,
        count,
        submissions,
        reflections,
        unavailable,
      });
    }

    return { cells, totalActions, activeDays };
  }, [byDate, currentMonth, currentYear, minKnownDate, now, selectedMonth, selectedYear]);

  const yearData = useMemo(() => {
    const todayMidnight = new Date(currentYear, currentMonth, now.getDate());
    const jan1 = new Date(selectedYear, 0, 1);
    const dec31 = new Date(selectedYear, 11, 31);
    const startSunday = new Date(jan1);
    startSunday.setDate(jan1.getDate() - jan1.getDay());

    const weeks: Array<
      Array<{
        date: string;
        count: number;
        submissions: number;
        reflections: number;
        outsideYear: boolean;
        unavailable: boolean;
      }>
    > = [];

    let totalActions = 0;
    let activeDays = 0;
    const cursor = new Date(startSunday);

    while (cursor <= dec31) {
      const week: (typeof weeks)[number] = [];
      for (let dow = 0; dow < 7; dow++) {
        const iso = toLocalDateIso(cursor);
        const outsideYear = cursor.getFullYear() !== selectedYear;
        const point = outsideYear ? undefined : byDate.get(iso);
        const submissions = point?.submissions ?? 0;
        const reflections = point?.reflections ?? 0;
        const count = submissions + reflections;
        const inFuture = cursor > todayMidnight;
        const beforeHistory = minKnownDate !== null ? iso < minKnownDate : true;
        const unavailable = !outsideYear && (inFuture || (count === 0 && beforeHistory));

        if (!outsideYear) {
          totalActions += count;
          if (count > 0) activeDays += 1;
        }

        week.push({ date: iso, count, submissions, reflections, outsideYear, unavailable });
        cursor.setDate(cursor.getDate() + 1);
      }
      weeks.push(week);
    }

    return { weeks, totalActions, activeDays };
  }, [byDate, currentMonth, currentYear, minKnownDate, now, selectedYear]);

  function shiftMonth(delta: number) {
    const next = new Date(selectedYear, selectedMonth + delta, 1);
    if (next.getFullYear() > currentYear || (next.getFullYear() === currentYear && next.getMonth() > currentMonth)) {
      return;
    }
    setSelectedYear(next.getFullYear());
    setSelectedMonth(next.getMonth());
    setHoveredLabel(null);
  }

  function getCellTone(count: number, unavailable: boolean, isSelected: boolean): string {
    const ring = isSelected
      ? "ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--surface)]"
      : "";
    if (count >= 5) return `bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-fg)] ${ring}`;
    if (count >= 3) return `bg-[var(--brand-mid)]/80 border-[var(--brand-mid)] text-[var(--accent-fg)] ${ring}`;
    if (count >= 2) return `bg-[var(--brand-muted)] border-[var(--brand-border)] text-[var(--text)] ${ring}`;
    if (count >= 1) return `bg-[var(--brand-soft)] border-[var(--brand-border)] text-[var(--text)] ${ring}`;
    if (unavailable) return `bg-transparent border-dashed border-[var(--border)] text-[var(--text-muted)] ${ring}`;
    return `bg-[var(--surface-muted)] border-[var(--border)] text-[var(--text-secondary)] ${ring}`;
  }

  const activeTotal = viewMode === "month" ? monthData.totalActions : yearData.totalActions;
  const activeDayCount = viewMode === "month" ? monthData.activeDays : yearData.activeDays;
  const subtitle =
    hoveredLabel ??
    (viewMode === "month"
      ? `${activeDayCount} active day${activeDayCount === 1 ? "" : "s"} in ${monthHeading}`
      : `${activeDayCount} active day${activeDayCount === 1 ? "" : "s"} in ${selectedYear}`);

  return (
    <section
      id="activity-heatmap"
      aria-label="Learning activity heatmap"
      className="flex h-full w-full min-w-0 flex-col justify-between gap-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[length:var(--text-base)] font-semibold text-[var(--text)]">
            {activeTotal} learning action{activeTotal === 1 ? "" : "s"}{" "}
            {viewMode === "month" ? `in ${monthHeading}` : `in ${selectedYear}`}
          </h2>
          <p className="min-h-[20px] truncate text-[length:var(--text-xs)] text-[var(--text-muted)]">
            {subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {viewMode === "month" ? (
            <div className="inline-flex items-center gap-1" role="group" aria-label="Select month">
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => shiftMonth(-1)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-secondary)] transition hover:text-[var(--text)]"
              >
                <CaretLeft size={14} weight="bold" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Next month"
                disabled={isCurrentMonth}
                onClick={() => shiftMonth(1)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-secondary)] transition hover:text-[var(--text)] disabled:opacity-40"
              >
                <CaretRight size={14} weight="bold" aria-hidden="true" />
              </button>
            </div>
          ) : null}

          <div
            className="inline-flex rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-muted)] p-0.5 text-[length:var(--text-xs)]"
            role="group"
            aria-label="Heatmap range"
          >
            <button
              type="button"
              aria-pressed={viewMode === "month"}
              onClick={() => {
                setViewMode("month");
                setHoveredLabel(null);
              }}
              className={`rounded-[var(--radius-sm)] px-2.5 py-1 font-medium transition ${
                viewMode === "month"
                  ? "bg-[var(--surface)] text-[var(--text)] shadow-sm"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              Month
            </button>
            <button
              type="button"
              aria-pressed={viewMode === "year"}
              onClick={() => {
                setViewMode("year");
                setHoveredLabel(null);
              }}
              className={`rounded-[var(--radius-sm)] px-2.5 py-1 font-medium transition ${
                viewMode === "year"
                  ? "bg-[var(--surface)] text-[var(--text)] shadow-sm"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              Year
            </button>
          </div>
        </div>
      </div>

      <div className="flex h-[204px] items-center">
        {viewMode === "month" ? (
          <div className="mx-auto w-full max-w-md space-y-1">
            <div className="grid grid-cols-7 gap-1 text-center text-[length:var(--text-xs)] font-medium text-[var(--text-muted)]">
              {WEEKDAY_LABELS.map((day) => (
                <span key={day}>{day}</span>
              ))}
            </div>

            <div
              className="grid grid-cols-7 gap-1"
              role="grid"
              aria-label={`Calendar activity for ${monthHeading}`}
            >
              {monthData.cells.map((cell) => {
                if (!cell.date) {
                  return <span key={cell.key} className="h-7" aria-hidden="true" />;
                }
                const humanDate = new Date(`${cell.date}T00:00:00`).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                });
                const label =
                  cell.count > 0
                    ? `${humanDate}: ${cell.submissions} submission(s), ${cell.reflections} reflection(s)`
                    : cell.unavailable
                      ? `${humanDate}: No historical data`
                      : `${humanDate}: 0 learning actions`;

                return (
                  <button
                    key={cell.date}
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-pressed={selectedDate === cell.date}
                    onClick={() => onSelectDate?.(selectedDate === cell.date ? null : cell.date)}
                    onMouseEnter={() => setHoveredLabel(label)}
                    onFocus={() => setHoveredLabel(label)}
                    onMouseLeave={() => setHoveredLabel(null)}
                    className={`flex h-7 items-center justify-center rounded-[var(--radius-sm)] border text-[length:var(--text-xs)] font-medium tabular-nums transition hover:border-[var(--accent)] ${getCellTone(
                      cell.count,
                      cell.unavailable,
                      selectedDate === cell.date,
                    )}`}
                  >
                    {cell.dayNum}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div
            className="grid w-full gap-[2px]"
            style={{ gridTemplateColumns: `repeat(${yearData.weeks.length}, minmax(0, 1fr))` }}
            role="grid"
            aria-label={`Calendar activity for ${selectedYear}`}
          >
            {yearData.weeks.map((week, wIdx) => (
              <div key={week[0]?.date ?? wIdx} className="flex flex-col gap-[2px]">
                {week.map((day) => {
                  if (day.outsideYear) {
                    return (
                      <span
                        key={`${wIdx}-${day.date}`}
                        className="aspect-square w-full"
                        aria-hidden="true"
                      />
                    );
                  }
                  const humanDate = new Date(`${day.date}T00:00:00`).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  });
                  const label =
                    day.count > 0
                      ? `${humanDate}: ${day.submissions} submission(s), ${day.reflections} reflection(s)`
                      : day.unavailable
                        ? `${humanDate}: No historical data`
                        : `${humanDate}: 0 learning actions`;

                  return (
                    <button
                      key={day.date}
                      type="button"
                      title={label}
                      aria-label={label}
                      aria-pressed={selectedDate === day.date}
                      onClick={() => onSelectDate?.(selectedDate === day.date ? null : day.date)}
                      onMouseEnter={() => setHoveredLabel(label)}
                      onFocus={() => setHoveredLabel(label)}
                      onMouseLeave={() => setHoveredLabel(null)}
                      className={`aspect-square w-full rounded-[2px] border transition ${getCellTone(
                        day.count,
                        day.unavailable,
                        selectedDate === day.date,
                      )}`}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--text-xs)] text-[var(--text-muted)]">
        <span className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-[2px] border border-dashed border-[var(--border)]"
          />
          <span>No history yet</span>
        </span>
        <div className="flex items-center gap-1.5">
          <span>Less</span>
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-[2px] border border-[var(--border)] bg-[var(--surface-muted)]"
          />
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-[2px] border border-[var(--brand-border)] bg-[var(--brand-soft)]"
          />
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-[2px] border border-[var(--brand-border)] bg-[var(--brand-muted)]"
          />
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-[2px] border border-[var(--brand-mid)] bg-[var(--brand-mid)]/80"
          />
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-[2px] border border-[var(--accent)] bg-[var(--accent)]"
          />
          <span>More</span>
        </div>
      </div>
    </section>
  );
}
