import pg from "pg";

const url = new URL(process.env.DATABASE_URL!);
const name = url.pathname.slice(1);
url.pathname = "/postgres";
const client = new pg.Client({ connectionString: url.toString() });
await client.connect();
await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(name)} WITH (FORCE)`);
await client.query(`CREATE DATABASE ${client.escapeIdentifier(name)}`);
await client.end();
