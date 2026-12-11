import { z } from "zod";

import { isSelfHosted } from "@/config";
import { loadLocalDashboard, queryLocalDashboard } from "@/lib/dashboards/local";
import { filterValue } from "@/lib/dashboards/local-schema";
import { HttpError, readJson, route } from "@/lib/http";
import { ToolError } from "@/lib/tools";

type Context = { params: Promise<{ appId: string; dashboardId: string }> };
const paramsSchema = z.object({ appId: z.uuid(), dashboardId: z.uuid() });
const filtersSchema = z.object({ filters: z.record(z.string().max(40), filterValue) }).strict();

export const POST = route<Context>(async (request, user, { params }) => {
  if (!isSelfHosted()) throw new HttpError(404, "Not found");
  const ids = paramsSchema.safeParse(await params);
  if (!ids.success) throw new HttpError(404, "Dashboard not found");
  const { appId, dashboardId } = ids.data;
  const input = filtersSchema.safeParse(await readJson(request, { maxBytes: 4096 }));
  if (!input.success) throw new HttpError(400, "Invalid filters");
  const saved = await loadLocalDashboard(user.id, appId, dashboardId);
  if (!saved) throw new HttpError(404, "Dashboard not found");
  try {
    const results = await queryLocalDashboard({ appId, userId: user.id, orgId: saved.orgId }, saved.definition, input.data.filters);
    return Response.json({ results }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ToolError) throw new HttpError(error.code === "bad_filter" ? 400 : 503, error.message);
    throw error;
  }
});
