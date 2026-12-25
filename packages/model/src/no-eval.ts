import { z } from 'zod';

/**
 * Die Schutzregeln der Seite verbieten es, Code aus Text zu erzeugen. zod probiert das sonst aus.
 * Muss vor allen Schemas geladen sein.
 */
if ('document' in globalThis) z.config({ jitless: true });
