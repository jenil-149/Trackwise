"use client";

import { useMemo, useState } from "react";
import type { AnalyticsDailyPoint } from "@/types/api";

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
  const currentYear = new Date().getFullYear();
  const availableYears = useMemo(() => {
    const years = new Set<number>([currentYear]);
    for (const pt of dailySeries) {
      const yr = Number(pt.date.slice(0, 4));
      if (Number.isInteger(yr) && yr >= 2020 && yr <= currentYear + 1) {
        years.add(yr);
      }
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [dailySeries, currentYear]);

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [hoveredCell, setHoveredCell] = useState<{
    date: string;
    label: string;
  } | null>(null);

  const { weeks, monthLabels, totalActions, activeDays } = useMemo(() => {
    const byDate = new Map<string, AnalyticsDailyPoint>();
    let minKnownDate: string | null = null;
    let total = 0;
    let active = 0;

    for (const pt of dailySeries) {
      byDate.set(pt.date, pt);
      if (!minKnownDate || pt.date < minKnownDate) {
        minKnownDate = pt.date;
      }
      if (pt.date.startsWith(`${selectedYear}-`)) {
        const actions = pt.submissions + pt.reflections;
        total += actions;
        if (actions > 0) active += 1;
      }
    }

    const today = new Date();
    const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    const jan1 = new Date(selectedYear, 0, 1);
    const dec31 = new Date(selectedYear, 11, 31);
    // Align grid start cleanly to Sunday so rows map Sun..Sat.
    const startSunday = new Date(jan1);
    startSunday.setDate(jan1.getDate() - jan1.getDay());

    const weekCols: Array<
      Array<{
        date: string;
        count: number;
        submissions: number;
        accepted: number;
        reflections: number;
        outsideYear: boolean;
        unavailable: boolean;
      }>
    > = [];
    const monthMarkers: Array<{ col: number; label: string }> = [];

    const cursor = new Date(startSunday);
    let colIdx = 0;
    let lastMonth = -1;

    while (cursor <= dec31) {
      const week: (typeof weekCols)[number] = [];
      for (let dow = 0; dow < 7; dow++) {
        const iso = toLocalDateIso(cursor);
        const outsideYear = cursor.getFullYear() !== selectedYear;
        const point = outsideYear ? undefined : byDate.get(iso);
        const submissions = point?.submissions ?? 0;
        const accepted = point?.accepted ?? 0;
        const reflections = point?.reflections ?? 0;
        const count = submissions + reflections;
        const inFuture = cursor > todayMidnight;
        const beforeHistory = minKnownDate !== null ? iso < minKnownDate : true;
        const unavailable = !outsideYear && (inFuture || (count === 0 && beforeHistory));

        if (!outsideYear && cursor.getMonth() !== lastMonth) {
          lastMonth = cursor.getMonth();
          monthMarkers.push({
            col: colIdx,
            label: cursor.toLocaleDateString(undefined, { month: "short" }),
          });
        }

        week.push({
          date: iso,
          count,
          submissions,
          accepted,
          reflections,
          outsideYear,
          unavailable,
        });
        cursor.setDate(cursor.getDate() + 1);
      }
      weekCols.push(week);
      colIdx += 1;
    }

    return {
      weeks: weekCols,
      monthLabels: monthMarkers,
      totalActions: total,
      activeDays: active,
    };
  }, [dailySeries, selectedYear]);

  function getCellClass(
    count: number,
    unavailable: boolean,
    outsideYear: boolean,
    isSelected: boolean,
  ): string {
    if (outsideYear) return "bg-transparent border-transparent pointer-events-none";
    const ring = isSelected ? "ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--surface)]" : "";
    if (count >= 5) return `bg-[var(--accent)] border-[var(--accent)] ${ring}`;
    if (count >= 3) return `bg-[var(--accent)]/75 border-[var(--accent)]/75 ${ring}`;
    if (count >= 2) return `bg-[var(--accent)]/50 border-[var(--accent)]/50 ${ring}`;
    if (count >= 1) return `bg-[var(--accent)]/25 border-[var(--accent)]/35 ${ring}`;
    if (unavailable) return `bg-transparent border-dashed border-[var(--border)] ${ring}`;
    return `bg-[var(--surface-muted)] border-[var(--border)] ${ring}`;
  }

  return (
    <section
      id="activity-heatmap"
      aria-label="Annual learning activity heatmap"
      className="h-full w-full min-w-0 space-y-2.5 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[length:var(--text-base)] font-semibold text-[var(--text)]">
            {totalActions} learning action{totalActions === 1 ? "" : "s"} in {selectedYear}
          </h2>
          <p className="min-h-[18px] text-[length:var(--text-xs)] text-[var(--text-muted)]">
            {hoveredCell
              ? hoveredCell.label
              : `${activeDays} active day${activeDays === 1 ? "" : "s"} (Jan – Dec ${selectedYear})`}
          </p>
        </div>

        {availableYears.length > 1 ? (
          <div className="flex items-center gap-1" role="group" aria-label="Activity year">
            {availableYears.map((yr) => (
              <button
                key={yr}
                type="button"
                aria-pressed={selectedYear === yr}
                onClick={() => setSelectedYear(yr)}
                className={`rounded-[var(--radius-sm)] px-2.5 py-1 text-[length:var(--text-xs)] font-medium transition ${
                  selectedYear === yr
                    ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                    : "border border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-secondary)] hover:text-[var(--text)]"
                }`}
              >
                {yr}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="overflow-x-auto pb-1">
        <div className="inline-flex min-w-max flex-col gap-1">
          <div className="flex pl-7 text-[11px] text-[var(--text-muted)]">
            {weeks.map((week, idx) => {
              const marker = monthLabels.find((m) => m.col === idx);
              return (
                <span key={week[0]?.date ?? idx} className="w-[15px] shrink-0 text-left">
                  {marker ? marker.label : ""}
                </span>
              );
            })}
          </div>

          <div className="flex items-start gap-2">
            <div
              className="flex flex-col justify-between py-0.5 text-[10px] text-[var(--text-muted)]"
              style={{ height: "102px" }}
            >
              <span aria-hidden="true">Mon</span>
              <span aria-hidden="true">Wed</span>
              <span aria-hidden="true">Fri</span>
            </div>

            <div className="flex gap-[3px]" role="grid" aria-label={`Calendar activity for ${selectedYear}`}>
              {weeks.map((week, wIdx) => (
                <div key={week[0]?.date ?? wIdx} className="flex flex-col gap-[3px]">
                  {week.map((day) => {
                    if (day.outsideYear) {
                      return <span key={`${wIdx}-${day.date}`} className="h-3 w-3" aria-hidden="true" />;
                    }
                    const humanDate = new Date(`${day.date}T00:00:00`).toLocaleDateString(
                      undefined,
                      { month: "short", day: "numeric", year: "numeric" },
                    );
                    const label =
                      day.count > 0
                        ? `${humanDate}: ${day.submissions} submission(s), ${day.reflections} reflection(s)`
                        : day.unavailable
                          ? `${humanDate}: No historical data available`
                          : `${humanDate}: 0 learning actions`;

                    return (
                      <button
                        key={day.date}
                        type="button"
                        title={label}
                        aria-label={label}
                        aria-pressed={selectedDate === day.date}
                        onClick={() =>
                          onSelectDate?.(selectedDate === day.date ? null : day.date)
                        }
                        onMouseEnter={() => setHoveredCell({ date: day.date, label })}
                        onFocus={() => setHoveredCell({ date: day.date, label })}
                        onMouseLeave={() => setHoveredCell(null)}
                        className={`block h-3 w-3 rounded-[2px] border transition ${getCellClass(
                          day.count,
                          day.unavailable,
                          day.outsideYear,
                          selectedDate === day.date,
                        )}`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-[var(--text-muted)]">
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
            className="inline-block h-2.5 w-2.5 rounded-[2px] border border-[var(--accent)]/35 bg-[var(--accent)]/25"
          />
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-[2px] border border-[var(--accent)]/50 bg-[var(--accent)]/50"
          />
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-[2px] border border-[var(--accent)]/75 bg-[var(--accent)]/75"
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
