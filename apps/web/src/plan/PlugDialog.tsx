import { CATEGORY_LABEL, deviceType, freePorts, nextName, uid, type Item } from '@infradesk/model';
import { locked, connect, useStore } from '../model/store';
import { Button, Dialog } from '../ui/kit';

export interface Plug {
  /** Freier Anschluss an der Dose */
  port: string;
  desk: Item;
}

/** Steckt das Kabel und zeigt den Weg am Arbeitsplatz. */
export function plugIn(from: string, to: string, item: Item, tag?: string) {
  if (connect(from, to, tag)) useStore.setState({ selection: { type: 'item', id: item.id } });
}

const NEW = ['pc', 'laptop', 'phone'];

/** Fragt nach, wenn am Arbeitsplatz nicht genau ein Gerät auf ein Kabel wartet. */
export function PlugDialog({ plug: { port, desk }, onClose }: { plug: Plug; onClose: () => void }) {
  const doc = useStore((s) => s.doc);
  const waiting = freePorts(doc, desk.id);
  const add = (typeId: string) => {
    const { update } = useStore.getState();
    const id = uid('d');
    const tag = `plug-${id}`;
    // Gerät und Kabel sind ein gemeinsamer Rückgängig-Schritt
    update((d) => void d.devices.push({ id, typeId, name: nextName(d, typeId), itemId: desk.id }), tag);
    if (!locked()) plugIn(port, `${id}:lan`, desk, tag);
    useStore.getState().endGesture();
    onClose();
  };
  return (
    <Dialog title={`Was bekommt das Kabel an ${desk.name}?`} onClose={onClose}>
      {waiting.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {waiting.map((p) => (
            <Button key={p.id} variant="solid" onClick={() => (onClose(), plugIn(port, p.id, desk))}>
              {p.device.name} ({CATEGORY_LABEL[deviceType(p.device.typeId).category]})
            </Button>
          ))}
        </div>
      )}
      <p className="mb-2 text-sm text-soft">{waiting.length ? 'Oder ein neues Gerät hinstellen und anschließen:' : 'Dort wartet kein Gerät auf ein Kabel. Neues Gerät hinstellen und anschließen:'}</p>
      <div className="flex flex-wrap gap-2">
        {NEW.map((id) => (
          <Button key={id} onClick={() => add(id)}>
            {CATEGORY_LABEL[deviceType(id).category]}
          </Button>
        ))}
      </div>
    </Dialog>
  );
}
