/** Mit `url` läuft InfraDesk auf einem Server unter dieser Adresse. Ohne antwortet es nur dem eigenen Computer. */
export class Config {
  constructor(
    readonly url?: URL,
    private readonly testing = false,
  ) {}

  /** `second` = 'off' erlaubt auf einem Testserver hinter einem SSH-Tunnel die Anmeldung nur mit Passwort. */
  static from(value = process.env.INFRADESK_URL, second = process.env.INFRADESK_SECOND_FACTOR) {
    if (!value) return new Config();
    const url = URL.canParse(value) ? new URL(value) : undefined;
    // Durch einen SSH-Tunnel ist auch http://localhost sicher
    const safe = url && (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost'));
    if (!safe || url.pathname !== '/') throw new Error('INFRADESK_URL muss so aussehen: https://infradesk.example.at');
    if (second === 'off' && url.hostname !== 'localhost') throw new Error('INFRADESK_SECOND_FACTOR=off geht nur mit einer Adresse auf localhost.');
    return new Config(url, second === 'off');
  }
  get server() {
    return !!this.url;
  }
  /** Muss jeder einen zweiten Faktor haben? */
  get secondRequired() {
    return this.server && !this.testing;
  }
  get https() {
    return this.url?.protocol === 'https:';
  }
  /**
   * Mit `__Host-` nimmt der Browser das Cookie nur über HTTPS und nur von genau dieser Adresse an.
   * Cookies von localhost gelten für alle Ports, deshalb heißt es dort anders als beim InfraDesk auf dem eigenen Computer.
   */
  get cookie() {
    return this.https ? '__Host-infradesk' : this.server ? 'infradesk-server' : 'infradesk';
  }
}
