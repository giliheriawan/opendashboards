import { z } from "zod";

export const filterValue = z.union([z.string().max(200), z.number(), z.null()]);

const filter = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  label: z.string().trim().min(1).max(70),
  type: z.enum(["text", "number", "date"]),
  defaultValue: filterValue,
}).strict();

const widget = z.object({
  id: filter.shape.id,
  title: z.string().trim().min(1).max(120),
  type: z.enum(["metric", "table", "bar", "line"]),
  sql: z.string().trim().min(1).max(12_000),
  params: z.array(filter.shape.id).max(12).describe("Filter IDs in positional SQL parameter order, e.g. ['region'] binds the region value to $1."),
  categoryColumn: z.string().min(1).max(100).optional().describe("SQL result column for the x-axis of a chart."),
  valueColumn: z.string().min(1).max(100).optional().describe("Numeric SQL result column for a chart or the first row of a metric."),
}).strict();

export const localDashboardSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullable(),
  connectionId: z.uuid(),
  filters: z.array(filter).max(6),
  widgets: z.array(widget).min(1).max(8),
}).strict();

export type LocalDashboardDefinition = z.infer<typeof localDashboardSchema>;
export type LocalWidget = z.infer<typeof widget>;
export type LocalFilter = z.infer<typeof filter>;
export type FilterValue = z.infer<typeof filterValue>;
export type WidgetDisplay = Omit<LocalWidget, "sql" | "params">;
export type WidgetData = { columns: string[]; rows: Record<string, unknown>[]; truncated: boolean };
export type WidgetResult = { id: string; data: WidgetData } | { id: string; error: string };

export function isFilterValue(filter: LocalFilter, value: FilterValue): boolean {
  if (value === null) return true;
  if (filter.type === "number") return typeof value === "number" && Number.isFinite(value);
  if (typeof value !== "string") return false;
  if (filter.type === "text") return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
