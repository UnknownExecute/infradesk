import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { stateQuery, useSession, type Tenant } from './api';
import { App } from './App';
import { useStore } from './model/store';
import { openTenant, useSync } from './model/sync';
import { ExpiredDialog, inviteToken, InviteScreen, LoginScreen, SecondFactorScreen, SsoCodeScreen, NoTenants } from './panels/access';
import { ssoDone, SsoDoneScreen, ssoMessage, ssoStart, SsoStartScreen } from './panels/sso';
import { Setup } from './panels/tenants';
import { Button } from './ui/kit';
import { useTheme } from './ui/useTheme';

const here = () => ['localhost', '127.0.0.1'].includes(location.hostname);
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
  const expired = useSession((s) => s.expired);
  const [invite] = useState(inviteToken);
  const first = !invite && !ssoDone && !ssoStart && data?.user && !data.setup && !tenantId ? lastTenant(data.tenants)?.id : undefined;

  useEffect(() => {
    if (!data?.user) return;
    useStore.setState({ userName: data.user.name, admin: data.user.admin });
    useSession.setState({ userId: data.user.id, login: data.user.login ?? '', hasPassword: data.user.hasPassword });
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

  // Ein Link kann auch in ein schon offenes Fenster eingefügt werden
  useEffect(() => {
    const changed = () => inviteToken() && location.reload();
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);

  if (ssoStart) return <SsoStartScreen start={ssoStart} />;
  if (invite) return <InviteScreen token={invite} providers={data?.sso ?? []} />;
  if (tenantId)
    return (
      <>
        <App theme={theme} />
        {expired && <ExpiredDialog />}
      </>
    );
  if ((error && !data) || failed)
    return (
      <main className="grid h-full place-items-center p-6">
        <div className="max-w-md rounded-2xl bg-panel p-7">
          <h1 className="mb-2 text-xl font-bold">InfraDesk ist nicht erreichbar</h1>
          <p className="mb-5 text-soft">{here() ? 'Starte InfraDesk auf diesem Computer und lass das schwarze Fenster offen. Danach geht es hier weiter.' : 'Prüfe deine Internetverbindung und versuche es noch einmal.'}</p>
          <Button variant="solid" disabled={isFetching} onClick={() => (setFailed(false), void refetch())}>
            Erneut versuchen
          </Button>
        </div>
      </main>
    );
  if (data?.waiting) return <SsoCodeScreen />;
  if (data?.login && !data.user) return <LoginScreen providers={data.sso} message={ssoMessage} />;
  if (data && ssoDone) return <SsoDoneScreen />;
  if (data?.setup) return <SecondFactorScreen />;
  if (data?.user && !data.user.admin && !data.tenants.length) return <NoTenants name={data.user.name} />;
  if (data && (!data.user || !data.tenants.length)) return <Setup userName={data.user?.name} server={data.server} />;
  return null;
}
