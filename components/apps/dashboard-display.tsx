import { createHash } from "node:crypto";

import { isSelfHosted } from "@/config";
import { loadLocalDashboard } from "@/lib/dashboards/local";
import { requireKnownUser } from "@/lib/orgs";

import { DashboardTitle } from "./dashboard-title";
import { LiveDashboard } from "./live-dashboard";
import { LocalDashboard } from "./local-dashboard";

type Props = Parameters<typeof LiveDashboard>[0];

export async function DashboardDisplay({ appId, dashboard, readOnly = false }: Props) {
  if (!isSelfHosted()) return <LiveDashboard appId={appId} dashboard={dashboard} readOnly={readOnly} />;
  const user = await requireKnownUser();
  const saved = await loadLocalDashboard(user.id, appId, dashboard.id);
  const definition = saved?.definition;
  const revision = definition && createHash("sha256").update(JSON.stringify(definition)).digest("hex");

  return (
    <section className="min-h-0 flex-1 overflow-y-auto bg-neutral-50/70">
      <DashboardTitle appId={appId} dashboard={dashboard} readOnly={readOnly} />
      {definition ? (
        <LocalDashboard
          key={revision}
          appId={appId}
          dashboardId={dashboard.id}
          filters={definition.filters}
          widgets={definition.widgets.map(({ id, title, type, categoryColumn, valueColumn }) => ({
            id, title, type, categoryColumn, valueColumn,
          }))}
        />
      ) : (
        <p className="p-6 text-sm text-muted-foreground">This dashboard has no local definition. Use Build to create a dashboard from your PostgreSQL source.</p>
      )}
    </section>
  );
}
