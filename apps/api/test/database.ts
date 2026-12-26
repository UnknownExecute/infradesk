import pg from 'pg';
import { Db } from '../src/db';

/** Eine leere Datenbank je Testdatei: eingebettet oder, mit TEST_DATABASE_URL, auf einem PostgreSQL-Server. */
export async function openTestDb() {
  const server = process.env.TEST_DATABASE_URL;
  if (!server) return Db.open({});
  const name = `infradesk_test_${crypto.randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString: server });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = new URL(server);
  url.pathname = `/${name}`;
  return Db.open({ url: url.href });
}
