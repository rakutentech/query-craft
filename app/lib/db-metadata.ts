export interface TableField {
  name: string;
  type: string;
  nullable: boolean;
  key: string;
  default: any;
  extra: string;
}

export interface TableStats {
  recordCount: number | null;
  estimatedRows: number | null;
  dataLength: number | null;
  indexLength: number | null;
  createTime: string | null;
  updateTime: string | null;
  comment: string | null;
}

/**
 * Escapes a SQL string literal value for single-quoted SQL contexts.
 * PostgreSQL uses standard_conforming_strings = on by default, so backslashes
 * must not be doubled for PostgreSQL.
 */
export function escapeSqlStringLiteral(value: string, dbDriver?: string): string {
  if (dbDriver === 'postgresql') {
    return value.replace(/'/g, "''");
  }
  return value.replace(/\\/g, '\\\\').replace(/'/g, "''");
}

/**
 * Quotes a MySQL/MariaDB identifier safely with backticks.
 */
export function quoteMySQLIdentifier(identifier: string): string {
  return `\`${identifier.replace(/`/g, '``')}\``;
}

/**
 * Splits an optionally schema-qualified table name (e.g. "analytics.events" or "users")
 * into `{ schema, table }`, defaulting `schema` to `"public"`.
 */
export function splitSchemaAndTable(tableName: string): { schema: string; table: string } {
  const dotIndex = tableName.indexOf('.');
  if (dotIndex > 0 && dotIndex < tableName.length - 1) {
    return {
      schema: tableName.slice(0, dotIndex),
      table: tableName.slice(dotIndex + 1),
    };
  }
  return { schema: 'public', table: tableName };
}

/**
 * Quotes a PostgreSQL identifier (including optional `schema.table`) safely with double quotes.
 */
export function quotePostgresIdentifier(tableName: string): string {
  const quotePart = (part: string) => `"${part.replace(/"/g, '""')}"`;
  const dotIndex = tableName.indexOf('.');
  if (dotIndex > 0 && dotIndex < tableName.length - 1) {
    return `${quotePart(tableName.slice(0, dotIndex))}.${quotePart(tableName.slice(dotIndex + 1))}`;
  }
  return quotePart(tableName);
}

/**
 * Returns the SQL query to list base tables and views for the given database driver.
 */
export function buildListTablesQuery(dbDriver: string): string {
  if (dbDriver === 'postgresql') {
    return `
      SELECT table_schema, table_name
      FROM information_schema.tables
      WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
        AND table_type IN ('BASE TABLE', 'VIEW')
      ORDER BY table_schema, table_name;
    `;
  }
  return 'SHOW TABLES;';
}

/**
 * Maps raw rows from `buildListTablesQuery` into an array of table names.
 */
export function mapListTablesResult(dbDriver: string, rows: any[]): string[] {
  if (dbDriver === 'postgresql') {
    return rows.map((row: any) => {
      const name = String(row.table_name);
      // Prefix with schema if non-public OR if the table name itself contains a dot
      // so splitSchemaAndTable/quotePostgresIdentifier resolve "public"."a.b" unambiguously.
      if ((row.table_schema && row.table_schema !== 'public') || name.includes('.')) {
        return `${row.table_schema || 'public'}.${name}`;
      }
      return name;
    });
  }
  return rows.map((row: any) => String(Object.values(row)[0]));
}

/**
 * Returns the SQL query to inspect columns and key metadata for a table.
 * Uses `pg_index`/`pg_attribute` on PostgreSQL so read-only users can see PRI/UNI keys.
 */
export function buildTableFieldsQuery(dbDriver: string, tableName: string): string {
  if (dbDriver === 'postgresql') {
    const { schema, table } = splitSchemaAndTable(tableName);
    const escapedSchema = escapeSqlStringLiteral(schema, 'postgresql');
    const escapedTable = escapeSqlStringLiteral(table, 'postgresql');
    return `
      SELECT
        c.column_name AS "Field",
        c.data_type AS "Type",
        c.is_nullable AS "Null",
        COALESCE(
          (
            SELECT CASE
              WHEN i.indisprimary THEN 'PRI'
              WHEN i.indisunique THEN 'UNI'
              ELSE ''
            END
            FROM pg_class tbl
            JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
            JOIN pg_attribute a
              ON a.attrelid = tbl.oid
              AND a.attname = c.column_name
              AND a.attnum > 0
              AND NOT a.attisdropped
            JOIN pg_index i
              ON i.indrelid = tbl.oid
              AND a.attnum = ANY(i.indkey)
            WHERE ns.nspname = c.table_schema
              AND tbl.relname = c.table_name
              AND (i.indisprimary OR i.indisunique)
            ORDER BY i.indisprimary DESC, i.indisunique DESC
            LIMIT 1
          ),
          ''
        ) AS "Key",
        c.column_default AS "Default",
        CASE
          WHEN c.column_default LIKE 'nextval(%' OR c.is_identity = 'YES' THEN 'auto_increment'
          ELSE ''
        END AS "Extra"
      FROM information_schema.columns c
      WHERE c.table_schema = '${escapedSchema}'
        AND c.table_name = '${escapedTable}'
      ORDER BY c.ordinal_position;
    `;
  }

  return `DESCRIBE ${quoteMySQLIdentifier(tableName)};`;
}

/**
 * Maps raw rows from `buildTableFieldsQuery` into `TableField[]`.
 */
export function mapTableFieldsResult(rows: any[]): TableField[] {
  return rows.map((row: any) => ({
    name: row.Field || '',
    type: row.Type || '',
    nullable: row.Null === 'YES',
    key: row.Key || '',
    default: row.Default ?? null,
    extra: row.Extra || '',
  }));
}

/**
 * Returns a `SELECT COUNT(*)` query with properly quoted table identifier.
 */
export function buildTableCountQuery(dbDriver: string, tableName: string): string {
  const quoted =
    dbDriver === 'postgresql'
      ? quotePostgresIdentifier(tableName)
      : quoteMySQLIdentifier(tableName);
  return `SELECT COUNT(*) AS count FROM ${quoted};`;
}

/**
 * Returns the SQL query to fetch table size, estimated row count, and metadata.
 */
export function buildTableInfoQuery(dbDriver: string, tableName: string): string {
  if (dbDriver === 'postgresql') {
    const { schema, table } = splitSchemaAndTable(tableName);
    const escapedSchema = escapeSqlStringLiteral(schema, 'postgresql');
    const escapedTable = escapeSqlStringLiteral(table, 'postgresql');
    const regclassLiteral = escapeSqlStringLiteral(
      quotePostgresIdentifier(`${schema}.${table}`),
      'postgresql'
    );
    return `
      SELECT
        COALESCE(s.n_live_tup, c.reltuples::bigint) AS "TABLE_ROWS",
        pg_relation_size(c.oid) AS "DATA_LENGTH",
        pg_indexes_size(c.oid) AS "INDEX_LENGTH",
        NULL AS "CREATE_TIME",
        NULL AS "UPDATE_TIME",
        obj_description(c.oid, 'pg_class') AS "TABLE_COMMENT"
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
      WHERE n.nspname = '${escapedSchema}'
        AND c.relname = '${escapedTable}'
        AND c.oid = '${regclassLiteral}'::regclass;
    `;
  }

  const escapedTable = escapeSqlStringLiteral(tableName, dbDriver);
  return `
    SELECT
      TABLE_ROWS,
      DATA_LENGTH,
      INDEX_LENGTH,
      CREATE_TIME,
      UPDATE_TIME,
      TABLE_COMMENT
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = '${escapedTable}';
  `;
}

/**
 * Maps raw rows from `buildTableInfoQuery` into partial `TableStats`.
 */
export function mapTableInfoResult(rows: any[]): Partial<TableStats> {
  if (!rows || rows.length === 0) {
    return {};
  }
  const info = rows[0];
  return {
    estimatedRows:
      info.TABLE_ROWS !== null && info.TABLE_ROWS !== undefined ? Number(info.TABLE_ROWS) : null,
    dataLength:
      info.DATA_LENGTH !== null && info.DATA_LENGTH !== undefined ? Number(info.DATA_LENGTH) : null,
    indexLength:
      info.INDEX_LENGTH !== null && info.INDEX_LENGTH !== undefined
        ? Number(info.INDEX_LENGTH)
        : null,
    createTime: info.CREATE_TIME || null,
    updateTime: info.UPDATE_TIME || null,
    comment: info.TABLE_COMMENT || null,
  };
}
