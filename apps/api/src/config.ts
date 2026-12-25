/** Mit `url` läuft InfraDesk auf einem Server unter dieser Adresse. Ohne antwortet es nur dem eigenen Computer. */
export class Config {
  constructor(readonly url?: URL) {}

  static from(value = process.env.INFRADESK_URL) {
    if (!value) return new Config();
    const url = URL.canParse(value) ? new URL(value) : undefined;
    if (!url || url.protocol !== 'https:' || url.pathname !== '/') throw new Error('INFRADESK_URL muss so aussehen: https://infradesk.example.at');
    return new Config(url);
  }
  get server() {
    return !!this.url;
  }
}
