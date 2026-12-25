import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { stateQuery, type Tenant } from './api';
import { App } from './App';
import { useStore } from './model/store';
import { openTenant, useSync } from './model/sync';
import { Setup } from './panels/tenants';
import { Button } from './ui/kit';
import { useTheme } from './ui/useTheme';

const LAST = 'infradesk.tenant';

function lastTenant(tenants: Tenant[]) {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(LAST);
  } catch {
    /* ohne Speicher den ersten nehmen */
  }
  return tenants.find((t) => t.id === saved) ?? tenants[0];
}

export function Root() {
  const theme = useTheme();
  const { data, error, refetch, isFetching } = useQuery({ ...stateQuery, refetchOnWindowFocus: false });
  const tenantId = useSync((s) => s.tenantId);
  const [failed, setFailed] = useState(false);
  const first = data?.user && !tenantId ? lastTenant(data.tenants)?.id : undefined;

  useEffect(() => {
    if (data?.user) useStore.setState({ userName: data.user.name });
  }, [data?.user]);
  useEffect(() => {
    if (first && !failed) openTenant(first).catch(() => setFailed(true));
  }, [first, failed]);
  useEffect(() => {
    if (!tenantId) return;
    try {
      localStorage.setItem(LAST, tenantId);
    } catch {
      /* nicht gemerkt */
    }
  }, [tenantId]);

  if (tenantId) return <App theme={theme} />;
  if ((error && !data) || failed)
    return (
      <main className="grid h-full place-items-center p-6">
        <div className="max-w-md rounded-2xl bg-panel p-7">
          <h1 className="mb-2 text-xl font-bold">InfraDesk ist nicht erreichbar</h1>
          <p className="mb-5 text-soft">Starte InfraDesk auf diesem Computer und lass das schwarze Fenster offen. Danach geht es hier weiter.</p>
          <Button variant="solid" disabled={isFetching} onClick={() => (setFailed(false), void refetch())}>
            Erneut versuchen
          </Button>
        </div>
      </main>
    );
  if (data && (!data.user || !data.tenants.length)) return <Setup userName={data.user?.name} />;
  return null;
}
