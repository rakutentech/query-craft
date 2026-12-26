import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildListTablesQuery,
  buildTableCountQuery,
  buildTableFieldsQuery,
  buildTableInfoQuery,
  escapeSqlStringLiteral,
  mapListTablesResult,
  mapTableFieldsResult,
  mapTableInfoResult,
  quoteMySQLIdentifier,
  quotePostgresIdentifier,
  splitSchemaAndTable,
} from '../app/lib/db-metadata';

test('identifier quoting and string escaping neutralize embedded quotes and backslashes', () => {
  assert.equal(quoteMySQLIdentifier('user`orders'), '`user``orders`');
  assert.equal(quotePostgresIdentifier('users'), '"users"');
  assert.equal(quotePostgresIdentifier('analytics.user"events'), '"analytics"."user""events"');
  assert.equal(escapeSqlStringLiteral("o'hara\\test"), "o''hara\\\\test");
  assert.deepEqual(splitSchemaAndTable('users'), { schema: 'public', table: 'users' });
  assert.deepEqual(splitSchemaAndTable('analytics.events'), { schema: 'analytics', table: 'events' });
});

test('buildListTablesQuery and mapListTablesResult support MySQL/MariaDB and PostgreSQL', () => {
  assert.equal(buildListTablesQuery('mysql'), 'SHOW TABLES;');
  assert.deepEqual(
    mapListTablesResult('mysql', [{ Tables_in_app: 'users' }, { Tables_in_app: 'orders' }]),
    ['users', 'orders']
  );

  const pgQuery = buildListTablesQuery('postgresql');
  assert.match(pgQuery, /information_schema\.tables/i);
  assert.deepEqual(
    mapListTablesResult('postgresql', [
      { table_schema: 'public', table_name: 'users' },
      { table_schema: 'analytics', table_name: 'events' },
    ]),
    ['users', 'analytics.events']
  );
});

test('buildTableFieldsQuery and mapTableFieldsResult handle MySQL and PostgreSQL schema.table', () => {
  assert.equal(buildTableFieldsQuery('mariadb', 'order`items'), 'DESCRIBE `order``items`;');

  const pgFieldsQuery = buildTableFieldsQuery('postgresql', 'analytics.events');
  assert.match(pgFieldsQuery, /c\.table_schema = 'analytics'/);
  assert.match(pgFieldsQuery, /c\.table_name = 'events'/);

  const mapped = mapTableFieldsResult([
    {
      Field: 'id',
      Type: 'integer',
      Null: 'NO',
      Key: 'PRI',
      Default: "nextval('events_id_seq'::regclass)",
      Extra: 'auto_increment',
    },
    {
      Field: 'payload',
      Type: 'jsonb',
      Null: 'YES',
      Key: '',
      Default: null,
      Extra: '',
    },
  ]);

  assert.deepEqual(mapped, [
    {
      name: 'id',
      type: 'integer',
      nullable: false,
      key: 'PRI',
      default: "nextval('events_id_seq'::regclass)",
      extra: 'auto_increment',
    },
    {
      name: 'payload',
      type: 'jsonb',
      nullable: true,
      key: '',
      default: null,
      extra: '',
    },
  ]);
});

test('buildTableCountQuery, buildTableInfoQuery, and mapTableInfoResult support PostgreSQL and MySQL', () => {
  assert.equal(
    buildTableCountQuery('postgresql', 'analytics.events'),
    'SELECT COUNT(*) AS count FROM "analytics"."events";'
  );
  assert.equal(
    buildTableCountQuery('mysql', 'events'),
    'SELECT COUNT(*) AS count FROM `events`;'
  );

  const pgInfoQuery = buildTableInfoQuery('postgresql', 'analytics.events');
  assert.match(pgInfoQuery, /pg_relation_size/);
  assert.match(pgInfoQuery, /pg_indexes_size/);
  assert.match(pgInfoQuery, /n\.nspname = 'analytics'/);

  const mysqlInfoQuery = buildTableInfoQuery('mysql', "user's");
  assert.match(mysqlInfoQuery, /TABLE_NAME = 'user''s'/);

  assert.deepEqual(
    mapTableInfoResult([
      {
        TABLE_ROWS: '150',
        DATA_LENGTH: '16384',
        INDEX_LENGTH: '8192',
        CREATE_TIME: null,
        UPDATE_TIME: '2026-12-26T00:00:00Z',
        TABLE_COMMENT: 'Event log',
      },
    ]),
    {
      estimatedRows: 150,
      dataLength: 16384,
      indexLength: 8192,
      createTime: null,
      updateTime: '2026-12-26T00:00:00Z',
      comment: 'Event log',
    }
  );
});
