import "server-only";

import { and, eq } from "drizzle-orm";

import { getConnectionService } from "@/lib/connections";
import { getDb } from "@/lib/db";
import { dashboards } from "@/lib/db/schema";
import { appFacts } from "@/lib/orgs/access";
import { can } from "@/lib/orgs/policy";
import { postgresConfigSchema } from "@/lib/sources/postgres/catalog";
import { queryPostgres } from "@/lib/sources/postgres/client";
import { ToolError, type ToolContext } from "@/lib/tools";

import { getDashboardService } from ".";
import { isFilterValue, localDashboardSchema, type FilterValue, type LocalDashboardDefinition, type LocalWidget } from "./local-schema";

export async function loadLocalDashboard(userId: string, appId: string, dashboardId: string) {
  const app = await appFacts(getDb(), userId, appId);
  if (!app || !can("dashboard", "view", app.facts)) return null;
  const [row] = await getDb().select({ definition: dashboards.definition, title: dashboards.title, description: dashboards.description })
    .from(dashboards)
    .where(and(eq(dashboards.id, dashboardId), eq(dashboards.appId, appId)))
    .limit(1);
  const parsed = localDashboardSchema.safeParse(
    row?.definition && { ...row.definition, title: row.title, description: row.description },
  );
  return parsed.success ? { definition: parsed.data, orgId: app.orgId } : null;
}

function bindings(definition: LocalDashboardDefinition, overrides: Record<string, FilterValue>) {
  const values = new Map(definition.filters.map((filter) => [filter.id, filter.defaultValue]));
  for (const [id, value] of Object.entries(overrides)) {
    const filter = definition.filters.find((item) => item.id === id);
    if (!filter || !isFilterValue(filter, value)) throw new ToolError("bad_filter", `Invalid value for filter "${id}".`);
    values.set(id, value);
  }
  return values;
}

async function openSource(context: ToolContext, connectionId: string) {
  const connection = await getConnectionService().open(context.userId, connectionId, "postgres", {
    orgId: context.orgId,
    appId: context.appId,
  });
  if (!connection) throw new ToolError("source_unavailable", "The PostgreSQL source is unavailable. Check Data Connections.");
  return { ...postgresConfigSchema.parse(connection.config), password: connection.credential };
}

function runWidget(
  target: Awaited<ReturnType<typeof openSource>>,
  widget: LocalWidget,
  filters: Map<string, FilterValue>,
  limit: number,
) {
  const params = widget.params.map((id) => filters.get(id) ?? null);
  return queryPostgres(target, widget.sql, params, limit);
}

export async function queryLocalDashboard(
  context: ToolContext,
  definition: LocalDashboardDefinition,
  overrides: Record<string, FilterValue>,
) {
  const filters = bindings(definition, overrides);
  const target = await openSource(context, definition.connectionId);
  return Promise.all(definition.widgets.map(async (widget) => {
    try {
      const result = await runWidget(target, widget, filters, 300);
      if (Buffer.byteLength(JSON.stringify(result)) > 512 * 1024) {
        return { id: widget.id, error: "This query returned too much data. Ask Build to return fewer rows or columns." };
      }
      return { id: widget.id, data: result };
    } catch {
      return { id: widget.id, error: "The query failed. Check the source or ask Build to update this widget." };
    }
  }));
}

export async function saveLocalDashboard(
  context: ToolContext,
  definition: LocalDashboardDefinition,
  dashboardId: string | undefined,
  signal: AbortSignal,
) {
  const ids = new Set(definition.filters.map((filter) => filter.id));
  if (ids.size !== definition.filters.length || new Set(definition.widgets.map(({ id }) => id)).size !== definition.widgets.length) {
    throw new ToolError("duplicate_ids", "Filter IDs and widget IDs must each be unique.");
  }
  if (definition.filters.some((filter) => !isFilterValue(filter, filter.defaultValue))) {
    throw new ToolError("bad_filter", "Every filter default must match its type or be null.");
  }

  const values = bindings(definition, {});
  const target = await openSource(context, definition.connectionId);
  for (const widget of definition.widgets) {
    signal.throwIfAborted();
    if (widget.params.some((id) => !ids.has(id))) {
      throw new ToolError("bad_params", `Widget "${widget.title}" references an undefined filter.`);
    }
    let columns: string[];
    try {
      ({ columns } = await runWidget(target, widget, values, 1));
    } catch {
      throw new ToolError("bad_query", `The query for "${widget.title}" failed. Recheck its tables, aliases, and parameter types.`);
    }
    if (widget.type !== "table" && (!widget.valueColumn || !columns.includes(widget.valueColumn))) {
      throw new ToolError("bad_column", `Widget "${widget.title}" needs a valueColumn present in its query result.`);
    }
    if ((widget.type === "bar" || widget.type === "line") && (!widget.categoryColumn || !columns.includes(widget.categoryColumn))) {
      throw new ToolError("bad_column", `Chart "${widget.title}" needs a categoryColumn present in its query result.`);
    }
  }

  signal.throwIfAborted();
  const { title, description } = definition;
  const service = getDashboardService();
  if (dashboardId) {
    const updated = await service.update(context.userId, context.appId, dashboardId, { title, description, definition });
    if (!updated) throw new ToolError("not_found", "This dashboard no longer exists in the app.");
    return { id: dashboardId, title };
  }
  const created = await service.record(context.userId, context.appId, {
    artifactId: `local_${crypto.randomUUID()}`,
    title,
    description,
    definition,
  });
  if (!created) throw new ToolError("forbidden", "You cannot create dashboards in this app.");
  return { id: created.id, title };
}
