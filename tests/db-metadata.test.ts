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

test('identifier quoting and driver-aware string escaping handle quotes and backslashes', () => {
  assert.equal(quoteMySQLIdentifier('user`orders'), '`user``orders`');
  assert.equal(quotePostgresIdentifier('users'), '"users"');
  assert.equal(quotePostgresIdentifier('analytics.user"events'), '"analytics"."user""events"');
  assert.equal(quotePostgresIdentifier('public.a.b'), '"public"."a.b"');

  // MySQL/MariaDB escapes both backslashes and single quotes
  assert.equal(escapeSqlStringLiteral("o'hara\\test", 'mysql'), "o''hara\\\\test");
  // PostgreSQL (standard_conforming_strings = on) only escapes single quotes
  assert.equal(escapeSqlStringLiteral("we\\ird's", 'postgresql'), "we\\ird''s");

  assert.deepEqual(splitSchemaAndTable('users'), { schema: 'public', table: 'users' });
  assert.deepEqual(splitSchemaAndTable('analytics.events'), { schema: 'analytics', table: 'events' });
  assert.deepEqual(splitSchemaAndTable('public.a.b'), { schema: 'public', table: 'a.b' });
});

test('buildListTablesQuery and mapListTablesResult support views and dotted table names on PostgreSQL', () => {
  assert.equal(buildListTablesQuery('mysql'), 'SHOW TABLES;');
  assert.deepEqual(
    mapListTablesResult('mysql', [{ Tables_in_app: 'users' }, { Tables_in_app: 'orders' }]),
    ['users', 'orders']
  );

  const pgQuery = buildListTablesQuery('postgresql');
  assert.match(pgQuery, /information_schema\.tables/i);
  assert.match(pgQuery, /'BASE TABLE', 'VIEW'/);
  assert.deepEqual(
    mapListTablesResult('postgresql', [
      { table_schema: 'public', table_name: 'users' },
      { table_schema: 'public', table_name: 'a.b' },
      { table_schema: 'analytics', table_name: 'events' },
    ]),
    ['users', 'public.a.b', 'analytics.events']
  );
});

test('buildTableFieldsQuery uses pg_index/pg_attribute for read-only roles and preserves backslashes on PostgreSQL', () => {
  assert.equal(buildTableFieldsQuery('mariadb', 'order`items'), 'DESCRIBE `order``items`;');

  const pgFieldsQuery = buildTableFieldsQuery('postgresql', 'analytics.events');
  assert.match(pgFieldsQuery, /pg_index/);
  assert.match(pgFieldsQuery, /pg_attribute/);
  assert.doesNotMatch(pgFieldsQuery, /information_schema\.table_constraints/i);
  assert.match(pgFieldsQuery, /c\.table_schema = 'analytics'/);
  assert.match(pgFieldsQuery, /c\.table_name = 'events'/);

  const weirdFieldsQuery = buildTableFieldsQuery('postgresql', 'we\\ird');
  assert.match(weirdFieldsQuery, /c\.table_name = 'we\\ird'/);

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

test('buildTableCountQuery, buildTableInfoQuery, and mapTableInfoResult support PostgreSQL (with NULL UPDATE_TIME) and MySQL', () => {
  assert.equal(
    buildTableCountQuery('postgresql', 'analytics.events'),
    'SELECT COUNT(*) AS count FROM "analytics"."events";'
  );
  assert.equal(
    buildTableCountQuery('postgresql', 'public.a.b'),
    'SELECT COUNT(*) AS count FROM "public"."a.b";'
  );
  assert.equal(
    buildTableCountQuery('mysql', 'events'),
    'SELECT COUNT(*) AS count FROM `events`;'
  );

  const pgInfoQuery = buildTableInfoQuery('postgresql', 'analytics.events');
  assert.match(pgInfoQuery, /pg_relation_size/);
  assert.match(pgInfoQuery, /pg_indexes_size/);
  assert.match(pgInfoQuery, /NULL AS "UPDATE_TIME"/);
  assert.doesNotMatch(pgInfoQuery, /last_vacuum/);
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
        UPDATE_TIME: null,
        TABLE_COMMENT: 'Event log',
      },
    ]),
    {
      estimatedRows: 150,
      dataLength: 16384,
      indexLength: 8192,
      createTime: null,
      updateTime: null,
      comment: 'Event log',
    }
  );
});
