"use client";

import { RefreshCwIcon } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { FilterValue, LocalFilter, WidgetData, WidgetDisplay, WidgetResult } from "@/lib/dashboards/local-schema";

export function LocalDashboard({ appId, dashboardId, filters, widgets }: {
  appId: string;
  dashboardId: string;
  filters: LocalFilter[];
  widgets: WidgetDisplay[];
}) {
  const [selected, setSelected] = useState(() => Object.fromEntries(filters.map(({ id, defaultValue }) => [id, defaultValue])));
  const [run, setRun] = useState(() => ({ filters: selected }));
  const [results, setResults] = useState<WidgetResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      setError(null);
      setLoading(true);
      try {
        const response = await fetch(`/api/apps/${appId}/dashboards/${dashboardId}/data`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(run),
          signal: abort.signal,
        });
        const body = await response.json() as { results?: WidgetResult[]; error?: string };
        if (!response.ok || !body.results) throw new Error(body.error ?? "The dashboard data could not load.");
        if (!abort.signal.aborted) setResults(body.results);
      } catch (error) {
        if (!abort.signal.aborted) setError(error instanceof Error ? error.message : "The dashboard data could not load.");
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => abort.abort();
  }, [appId, dashboardId, run]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRun({ filters: selected });
  }

  return (
    <div className="mx-auto grid max-w-7xl gap-4 p-4 sm:p-6">
      <form onSubmit={apply} className="flex flex-wrap items-end gap-3">
        {filters.map((filter) => (
          <label key={filter.id} className="grid min-w-32 gap-1 text-sm font-medium">
            {filter.label}
            <Input
              type={filter.type}
              placeholder={filter.type === "date" ? undefined : "Any"}
              maxLength={200}
              value={selected[filter.id] ?? ""}
              onChange={(event) => {
                const value = event.target.value;
                const next: FilterValue = value === "" ? null : filter.type === "number" ? event.target.valueAsNumber : value;
                if (typeof next === "number" && !Number.isFinite(next)) return;
                setSelected((current) => ({ ...current, [filter.id]: next }));
              }}
            />
          </label>
        ))}
        {filters.length > 0 && <Button type="submit" size="sm" disabled={loading}>Apply filters</Button>}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setRun({ filters: run.filters })}
          disabled={loading}
        >
          <RefreshCwIcon aria-hidden />
          Refresh
        </Button>
      </form>
      {error && <p role="alert" className="rounded-lg border border-destructive/25 bg-white p-3 text-sm text-destructive">{error}</p>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy={loading}>
        {widgets.map((widget) => {
          const result = results.find(({ id }) => id === widget.id);
          return (
            <section key={widget.id} className={`min-w-0 rounded-xl border bg-card p-4 ${widget.type === "table" ? "sm:col-span-2" : ""}`}>
              <h2 className="mb-3 text-sm font-semibold">{widget.title}</h2>
              {!result ? (
                <p className="text-sm text-muted-foreground">{loading ? "Loading…" : "No data loaded."}</p>
              ) : "error" in result ? (
                <p role="alert" className="text-sm text-destructive">{result.error}</p>
              ) : (
                <Widget widget={widget} data={result.data} />
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function formatCell(value: unknown): string {
  if (value === undefined || value === null) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  if (typeof value === "number") return new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(value);
  return String(value);
}

function Widget({ widget, data }: { widget: WidgetDisplay; data: WidgetData }) {
  const { rows, columns, truncated } = data;
  if (!rows.length) return <p className="text-sm text-muted-foreground">No rows match these filters.</p>;
  if (widget.type === "metric") {
    return <p className="text-3xl font-semibold tabular-nums">{formatCell(rows[0][widget.valueColumn!])}</p>;
  }

  const chartRows = widget.categoryColumn && widget.valueColumn
    ? rows.map((row) => {
        const value = row[widget.valueColumn!];
        const numeric = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
        return { category: formatCell(row[widget.categoryColumn!]), value: Number.isFinite(numeric) ? numeric : null };
      })
    : [];
  const isChart = widget.type === "line" || widget.type === "bar";
  const chartData = chartRows.slice(0, 100);
  const Chart = widget.type === "line" ? LineChart : BarChart;
  return (
    <>
      {isChart && (
        <div className="h-56" role="img" aria-label={widget.title}>
          <ResponsiveContainer width="100%" height="100%">
            <Chart data={chartData} margin={{ left: 0, right: 8 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="category" tick={{ fontSize: 11 }} tickMargin={6} minTickGap={24} />
              <YAxis width={58} tick={{ fontSize: 11 }} />
              <Tooltip />
              {widget.type === "line"
                ? <Line dataKey="value" stroke="#2563eb" strokeWidth={2} dot={false} isAnimationActive={false} />
                : <Bar dataKey="value" fill="#2563eb" radius={[3, 3, 0, 0]} isAnimationActive={false} />}
            </Chart>
          </ResponsiveContainer>
        </div>
      )}
      {isChart && rows.length > chartData.length && <p className="mt-2 text-xs text-muted-foreground">Chart shows {chartData.length} points.</p>}
      {isChart ? (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-muted-foreground">View data</summary>
          <DataTable columns={columns} rows={rows} />
        </details>
      ) : <DataTable columns={columns} rows={rows} />}
      {truncated && <p className="mt-2 text-xs text-muted-foreground">Showing the first {rows.length} rows.</p>}
    </>
  );
}

function DataTable({ columns, rows }: Pick<WidgetData, "columns" | "rows">) {
  return (
    <div className="max-h-96 overflow-auto rounded-md border">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="sticky top-0 bg-muted">
          <tr>{columns.map((column, index) => <th key={index} scope="col" className="px-2 py-1.5 font-medium">{column}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-t">
              {columns.map((column, columnIndex) => <td key={columnIndex} className="max-w-72 truncate px-2 py-1.5">{formatCell(row[column])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
