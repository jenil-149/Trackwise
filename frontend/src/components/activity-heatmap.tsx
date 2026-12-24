"use client";

import { CalendarBlank, CaretLeft, CaretRight, Fire } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AnalyticsDailyPoint } from "@/types/api";

const WEEKDAY_LABELS = ["S", "M", "T", "W", "T", "F", "S"] as const;
const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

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
  const yearScrollRef = useRef<HTMLDivElement | null>(null);
  const currentMonthColRef = useRef<HTMLSpanElement | null>(null);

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
      isToday: boolean;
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
        isToday: false,
      });
    }

    let totalActions = 0;
    let activeDays = 0;
    let peakCount = 0;
    let submissionsSum = 0;
    let reflectionsSum = 0;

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
      const isToday =
        selectedYear === currentYear &&
        selectedMonth === currentMonth &&
        d === now.getDate();

      totalActions += count;
      submissionsSum += submissions;
      reflectionsSum += reflections;
      if (count > 0) activeDays += 1;
      if (count > peakCount) peakCount = count;

      cells.push({
        key: iso,
        date: iso,
        dayNum: d,
        count,
        submissions,
        reflections,
        unavailable,
        isToday,
      });
    }

    return { cells, totalActions, activeDays, peakCount, submissionsSum, reflectionsSum };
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
    const monthLabels: Array<{ label: string; monthIndex: number; colIndex: number }> = [];

    let totalActions = 0;
    let activeDays = 0;
    let peakCount = 0;
    let lastMonthSeen = -1;
    const cursor = new Date(startSunday);
    let colIndex = 0;

    while (cursor <= dec31) {
      const week: (typeof weeks)[number] = [];
      let monthForColumn = -1;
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
          if (monthForColumn === -1 && cursor.getDate() <= 7) {
            monthForColumn = cursor.getMonth();
          }
          totalActions += count;
          if (count > 0) activeDays += 1;
          if (count > peakCount) peakCount = count;
        }

        week.push({ date: iso, count, submissions, reflections, outsideYear, unavailable });
        cursor.setDate(cursor.getDate() + 1);
      }
      if (monthForColumn !== -1 && monthForColumn !== lastMonthSeen) {
        monthLabels.push({
          label: MONTH_SHORT[monthForColumn],
          monthIndex: monthForColumn,
          colIndex,
        });
        lastMonthSeen = monthForColumn;
      }
      weeks.push(week);
      colIndex += 1;
    }

    return { weeks, monthLabels, totalActions, activeDays, peakCount };
  }, [byDate, currentMonth, currentYear, minKnownDate, now, selectedYear]);

  // Keep current month automatically visible if the container scrolls on very narrow viewports
  useEffect(() => {
    if (viewMode !== "year") return;
    const container = yearScrollRef.current;
    const marker = currentMonthColRef.current;
    if (!container || !marker) return;
    if (container.scrollWidth > container.clientWidth) {
      const targetLeft = marker.offsetLeft - container.clientWidth + 88;
      container.scrollLeft = Math.max(0, targetLeft);
    }
  }, [viewMode, selectedYear]);

  function shiftMonth(delta: number) {
    const next = new Date(selectedYear, selectedMonth + delta, 1);
    if (
      next.getFullYear() > currentYear ||
      (next.getFullYear() === currentYear && next.getMonth() > currentMonth)
    ) {
      return;
    }
    setSelectedYear(next.getFullYear());
    setSelectedMonth(next.getMonth());
    setHoveredLabel(null);
  }

  function getCellClass(
    count: number,
    unavailable: boolean,
    isSelected: boolean,
    isToday = false,
  ): string {
    const selectionRing = isSelected
      ? "ring-2 ring-[var(--link)] ring-offset-2 ring-offset-[var(--surface)] z-10 scale-[1.06]"
      : isToday
        ? "ring-1 ring-[var(--link)]/65"
        : "";

    if (count >= 5) {
      return `border-transparent text-[var(--hm-4-fg)] shadow-[0_2px_6px_rgba(11,87,208,0.24)] [background:var(--hm-4-bg)] ${selectionRing}`;
    }
    if (count >= 3) {
      return `border-transparent text-[var(--hm-3-fg)] [background:var(--hm-3-bg)] ${selectionRing}`;
    }
    if (count >= 2) {
      return `border-transparent text-[var(--hm-2-fg)] [background:var(--hm-2-bg)] ${selectionRing}`;
    }
    if (count >= 1) {
      return `border-transparent text-[var(--hm-1-fg)] [background:var(--hm-1-bg)] ${selectionRing}`;
    }
    if (unavailable) {
      return `border-dashed border-[var(--border)] bg-transparent text-[var(--ink-quiet)]/60 ${selectionRing}`;
    }
    return `border-transparent bg-[var(--surface-chip)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] ${selectionRing}`;
  }

  const activeTotal = viewMode === "month" ? monthData.totalActions : yearData.totalActions;
  const activeDayCount = viewMode === "month" ? monthData.activeDays : yearData.activeDays;
  const peakCount = viewMode === "month" ? monthData.peakCount : yearData.peakCount;

  const intensityLegend = (
    <div
      className="flex items-center justify-end gap-1.5 text-[11.5px] text-[var(--ink-muted)]"
      aria-label="Activity intensity scale"
    >
      <span className="mr-0.5">Less</span>
      <span
        title="0 actions"
        aria-hidden="true"
        className="inline-block h-2.5 w-2.5 rounded-[3px] bg-[var(--surface-chip)]"
      />
      <span
        title="1 action"
        aria-hidden="true"
        className="inline-block h-2.5 w-2.5 rounded-[3px] [background:var(--hm-1-bg)]"
      />
      <span
        title="2 actions"
        aria-hidden="true"
        className="inline-block h-2.5 w-2.5 rounded-[3px] [background:var(--hm-2-bg)]"
      />
      <span
        title="3-4 actions"
        aria-hidden="true"
        className="inline-block h-2.5 w-2.5 rounded-[3px] [background:var(--hm-3-bg)]"
      />
      <span
        title="5+ actions"
        aria-hidden="true"
        className="inline-block h-2.5 w-2.5 rounded-[3px] [background:var(--hm-4-bg)]"
      />
      <span className="ml-0.5">More</span>
    </div>
  );

  return (
    <section
      id="activity-heatmap"
      aria-label="Learning activity heatmap"
      className="tw-card flex h-full w-full min-w-0 flex-col justify-between gap-4 p-5 sm:p-6"
    >
      {/* Fixed-height header row prevents vertical jump between Month & Year */}
      <div className="flex min-h-[36px] flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--brand-soft)] text-[var(--link)]">
            <CalendarBlank size={16} weight="fill" aria-hidden="true" />
          </span>
          <h2 className="flex flex-wrap items-baseline gap-x-1.5 text-[15px] font-[540] text-[var(--ink)]">
            <span className="tabular-nums">{activeTotal}</span>
            <span className="font-normal text-[var(--ink-muted)]">
              action{activeTotal === 1 ? "" : "s"} in{" "}
              {viewMode === "month" ? monthHeading : selectedYear}
            </span>
          </h2>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div
            className={`inline-flex items-center gap-1 transition-opacity duration-150 ${
              viewMode === "month" ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
            role="group"
            aria-label="Select month"
            aria-hidden={viewMode !== "month"}
          >
            <button
              type="button"
              tabIndex={viewMode === "month" ? 0 : -1}
              aria-label="Previous month"
              onClick={() => shiftMonth(-1)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-chip)] text-[var(--ink-muted)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
            >
              <CaretLeft size={14} weight="bold" aria-hidden="true" />
            </button>
            <button
              type="button"
              tabIndex={viewMode === "month" ? 0 : -1}
              aria-label="Next month"
              disabled={isCurrentMonth}
              onClick={() => shiftMonth(1)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-chip)] text-[var(--ink-muted)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] disabled:opacity-35"
            >
              <CaretRight size={14} weight="bold" aria-hidden="true" />
            </button>
          </div>

          <div
            className="inline-flex rounded-full bg-[var(--surface-chip)] p-1 text-[12.5px]"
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
              className={`rounded-full px-3 py-1 font-[500] transition ${
                viewMode === "month"
                  ? "bg-[var(--surface)] text-[var(--ink-black)] shadow-[var(--shadow-card)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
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
              className={`rounded-full px-3 py-1 font-[500] transition ${
                viewMode === "year"
                  ? "bg-[var(--surface)] text-[var(--ink-black)] shadow-[var(--shadow-card)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              Year
            </button>
          </div>
        </div>
      </div>

      {/* Consistent fixed-height content region eliminates layout jump */}
      <div className="flex min-h-[252px] flex-1 flex-col justify-between">
        {viewMode === "month" ? (
          <div className="flex flex-1 flex-col justify-between gap-5 sm:flex-row sm:items-end">
            <div className="flex flex-col justify-between gap-4 sm:min-w-[168px] sm:self-stretch sm:pb-1">
              <div className="space-y-3">
                <div>
                  <p className="text-[12px] text-[var(--ink-quiet)]">Active days</p>
                  <p className="mt-0.5 text-[28px] leading-[34px] font-[350] tabular-nums text-[var(--ink)]">
                    {activeDayCount}
                  </p>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[12.5px]">
                  <div>
                    <dt className="text-[var(--ink-quiet)]">Submissions</dt>
                    <dd className="font-[540] tabular-nums text-[var(--ink)]">
                      {monthData.submissionsSum}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--ink-quiet)]">Reflections</dt>
                    <dd className="font-[540] tabular-nums text-[var(--ink)]">
                      {monthData.reflectionsSum}
                    </dd>
                  </div>
                </dl>
                {peakCount > 0 ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-soft)] px-2.5 py-1 text-[12px] font-[500] tabular-nums text-[var(--link)]">
                    <Fire size={13} weight="fill" aria-hidden="true" />
                    <span>Peak {peakCount}/day</span>
                  </span>
                ) : null}
              </div>

              <p className="min-h-[34px] text-[12px] leading-[17px] text-[var(--ink-muted)]">
                {hoveredLabel ?? "Select a day to inspect logged activity."}
              </p>
            </div>

            <div className="flex flex-col items-stretch gap-2.5 sm:items-end">
              <div className="rounded-[var(--radius-sm)] bg-[var(--canvas)]/75 p-3">
                <div className="grid grid-cols-7 gap-1.5 pb-1.5 text-center text-[11px] font-[540] text-[var(--ink-quiet)]">
                  {WEEKDAY_LABELS.map((day, i) => (
                    <span key={`${day}-${i}`} className="w-7 sm:w-8">
                      {day}
                    </span>
                  ))}
                </div>
                <div
                  className="grid grid-cols-7 gap-1.5"
                  role="grid"
                  aria-label={`Calendar activity for ${monthHeading}`}
                >
                  {monthData.cells.map((cell) => {
                    if (!cell.date) {
                      return (
                        <span key={cell.key} className="h-7 w-7 sm:h-8 sm:w-8" aria-hidden="true" />
                      );
                    }
                    const humanDate = new Date(`${cell.date}T00:00:00`).toLocaleDateString(
                      undefined,
                      {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      },
                    );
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
                        className={`relative flex h-7 w-7 items-center justify-center rounded-[7px] border text-[11.5px] font-[500] tabular-nums transition duration-150 hover:scale-[1.08] sm:h-8 sm:w-8 ${getCellClass(
                          cell.count,
                          cell.unavailable,
                          selectedDate === cell.date,
                          cell.isToday,
                        )}`}
                      >
                        {cell.dayNum}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex w-full items-center justify-between gap-4 px-0.5 text-[11.5px] text-[var(--ink-muted)]">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="inline-block h-2.5 w-2.5 rounded-[3px] border border-dashed border-[var(--border-strong)]"
                  />
                  <span>No history</span>
                </span>
                {intensityLegend}
              </div>
            </div>
          </div>
        ) : (
          /* Compact Year view: fluid columns fit full width with zero scrollbar on desktop */
          <div className="flex flex-1 flex-col justify-between gap-3">
            <div className="flex flex-1 flex-col justify-center rounded-[var(--radius-sm)] bg-[var(--canvas)]/75 p-3.5">
              <div ref={yearScrollRef} className="w-full overflow-x-auto sm:overflow-visible">
                <div className="min-w-[440px] space-y-1.5 sm:min-w-0">
                  {/* Aligned Month Labels */}
                  <div
                    className="grid gap-[2px] pl-5 text-[10.5px] font-[500] text-[var(--ink-quiet)]"
                    style={{
                      gridTemplateColumns: `repeat(${yearData.weeks.length}, minmax(0, 1fr))`,
                    }}
                    aria-hidden="true"
                  >
                    {yearData.weeks.map((_, idx) => {
                      const found = yearData.monthLabels.find((m) => m.colIndex === idx);
                      const isCurr =
                        found &&
                        selectedYear === currentYear &&
                        found.monthIndex === currentMonth;
                      return (
                        <span
                          key={idx}
                          ref={isCurr ? currentMonthColRef : undefined}
                          className={`overflow-visible whitespace-nowrap ${
                            isCurr ? "font-[600] text-[var(--link)]" : ""
                          }`}
                        >
                          {found ? found.label : ""}
                        </span>
                      );
                    })}
                  </div>

                  {/* Weekday ticks + fluid square cells */}
                  <div className="flex items-stretch gap-1.5">
                    <div
                      className="grid w-3.5 shrink-0 grid-rows-7 items-center text-[9.5px] font-[500] leading-none text-[var(--ink-quiet)]"
                      aria-hidden="true"
                    >
                      <span />
                      <span>M</span>
                      <span />
                      <span>W</span>
                      <span />
                      <span>F</span>
                      <span />
                    </div>

                    <div
                      className="grid flex-1 gap-[2px]"
                      style={{
                        gridTemplateColumns: `repeat(${yearData.weeks.length}, minmax(0, 1fr))`,
                      }}
                      role="grid"
                      aria-label={`Calendar activity for ${selectedYear}`}
                    >
                      {yearData.weeks.map((week, wIdx) => (
                        <div key={week[0]?.date ?? wIdx} className="grid grid-rows-7 gap-[2px]">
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
                            const humanDate = new Date(`${day.date}T00:00:00`).toLocaleDateString(
                              undefined,
                              {
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                              },
                            );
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
                                onClick={() =>
                                  onSelectDate?.(selectedDate === day.date ? null : day.date)
                                }
                                onMouseEnter={() => setHoveredLabel(label)}
                                onFocus={() => setHoveredLabel(label)}
                                onMouseLeave={() => setHoveredLabel(null)}
                                className={`aspect-square w-full rounded-[2px] border transition duration-150 hover:scale-[1.35] hover:z-10 ${getCellClass(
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
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--ink-muted)]">
              <span className="truncate">
                {hoveredLabel ??
                  `${activeDayCount} active day${activeDayCount === 1 ? "" : "s"}${
                    peakCount > 0 ? ` · Peak ${peakCount}/day` : ""
                  }`}
              </span>
              {intensityLegend}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
