import type { Tenant } from '../api';
import { showDevice, showItem, useStore } from './store';
import { useSync } from './sync';

/** QR-Etiketten führen zu `/#ansehen=<Kunde>/<Objekt>`. */
const START = '#ansehen=';
const KEY = 'infradesk.link';

/** Merkt sich das Ziel für dieses Fenster, damit es auch nach dem Anmelden noch geöffnet wird. */
export function catchLink() {
  if (!location.hash.startsWith(START)) return false;
  sessionStorage.setItem(KEY, location.hash.slice(START.length));
  history.replaceState(null, '', location.pathname);
  return true;
}

/** Kunde, zu dem das gemerkte Ziel gehört */
export function linkedTenant(tenants: Tenant[]) {
  const link = sessionStorage.getItem(KEY);
  if (!link) return undefined;
  const found = tenants.find((t) => t.id === link.split('/')[0]);
  if (!found) {
    sessionStorage.removeItem(KEY);
    // Wird beim Zeichnen aufgerufen, die Meldung kommt danach
    queueMicrotask(() => useStore.getState().say('Dieses Etikett gehört zu einem Kunden, den es hier nicht gibt oder den du nicht sehen darfst.'));
  }
  return found;
}

/** Zeigt das gemerkte Ziel, sobald der Kunde offen ist. */
export function followLink() {
  const link = sessionStorage.getItem(KEY);
  // Der Link kann auch erst eintreffen, während noch ein anderer Kunde lädt
  if (!link || link.split('/')[0] !== useSync.getState().tenantId) return;
  sessionStorage.removeItem(KEY);
  let id = link.slice(link.indexOf('/') + 1);
  try {
    id = decodeURIComponent(id);
  } catch {
    /* bleibt, wie es ist */
  }
  const { doc, say, set } = useStore.getState();
  const item = doc.items.find((i) => i.id === id);
  if (item?.rack) set({ view: 'rack', rackId: id, selection: { type: 'item', id } });
  else if (item) showItem(id);
  else if (doc.devices.some((d) => d.id === id)) showDevice(id);
  else say('Das Objekt zu diesem Etikett steht nicht mehr im Plan.');
}
