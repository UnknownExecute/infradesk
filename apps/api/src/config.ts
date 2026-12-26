import { isPrivateIp } from '@infradesk/model';

/** Mit `url` läuft InfraDesk auf einem Server unter dieser Adresse. Ohne antwortet es nur dem eigenen Computer. */
export class Config {
  constructor(
    readonly url?: URL,
    private readonly testing = false,
  ) {}

  /** `test` = 'on' erlaubt auf einem Testserver im eigenen Netz die Anmeldung nur mit Passwort und ohne HTTPS. */
  static from(value = process.env.INFRADESK_URL, test = process.env.INFRADESK_TEST) {
    if (!value) return new Config();
    const url = URL.canParse(value) ? new URL(value) : undefined;
    const testing = test === 'on';
    const local = url?.hostname === 'localhost';
    const inside = local || (!!url && isPrivateIp(url.hostname));
    // Durch einen SSH-Tunnel ist auch http://localhost sicher
    const safe = url && (url.protocol === 'https:' || (url.protocol === 'http:' && (local || (testing && inside))));
    if (!safe || url.pathname !== '/') throw new Error('INFRADESK_URL muss so aussehen: https://infradesk.example.at');
    if (testing && !inside) throw new Error('INFRADESK_TEST=on geht nur mit localhost oder einer privaten IP-Adresse.');
    return new Config(url, testing);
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
   * Sonst gelten Cookies für alle Ports einer Adresse, deshalb heißt es dort anders als beim InfraDesk auf dem eigenen Computer.
   */
  get cookie() {
    return this.https ? '__Host-infradesk' : this.server ? 'infradesk-server' : 'infradesk';
  }
}
