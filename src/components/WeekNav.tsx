import { addDays, weekName, weekRange } from "../lib/week";

export function WeekNav({
  week,
  min,
  max,
  onChange,
}: {
  week: string;
  min: string;
  max: string;
  onChange: (week: string) => void;
}) {
  return (
    <div className="week-nav">
      <button
        className="round small"
        disabled={week <= min}
        onClick={() => onChange(addDays(week, -7))}
        aria-label="Semaine précédente"
      >
        ‹
      </button>
      <div className="week-label">
        <b>{weekName(week)}</b>
        <span className="note">{weekRange(week)}</span>
      </div>
      <button
        className="round small"
        disabled={week >= max}
        onClick={() => onChange(addDays(week, 7))}
        aria-label="Semaine suivante"
      >
        ›
      </button>
    </div>
  );
}
