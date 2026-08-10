/**
 * Converts a Prisma schema string to SQL DDL statements (CREATE TABLE, UNIQUE, FOREIGN KEY, etc.)
 */
export function parsePrismaToDDL(schemaText: string): string {
  // Remove block comments and line comments
  let cleaned = schemaText
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*/g, '');

  const modelRegex = /model\s+(\w+)\s*\{([^}]*)\}/g;
  const enumRegex = /enum\s+(\w+)\s*\{([^}]*)\}/g;

  const enums = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = enumRegex.exec(cleaned)) !== null) {
    enums.add(match[1]);
  }

  // Reset regex index
  modelRegex.lastIndex = 0;
  const models = new Map<string, string>();
  const modelNames = new Set<string>();
  while ((match = modelRegex.exec(cleaned)) !== null) {
    const name = match[1];
    const body = match[2];
    models.set(name, body);
    modelNames.add(name);
  }

  let ddl = '-- Parsed from Prisma Schema\n\n';

  models.forEach((body, modelName) => {
    const lines = body.split('\n');
    const columns: string[] = [];
    const foreignKeys: string[] = [];

    for (let line of lines) {
      line = line.trim();
      if (!line || line.startsWith('@@')) {
        // Handle model-level attributes
        if (line.startsWith('@@unique(')) {
          const uniqueFieldsMatch = line.match(/@@unique\(\s*\[\s*([^\]]+)\s*\]\s*\)/);
          if (uniqueFieldsMatch) {
            columns.push(`  UNIQUE (${uniqueFieldsMatch[1].split(',').map((f: string) => f.trim()).join(', ')})`);
          }
        }
        continue;
      }

      // Parse line: fieldName fieldType attributes...
      // Regex matches: first word (name), second word (type, optional ? or []), rest is attributes
      const fieldMatch = line.match(/^(\w+)\s+([\w\?\[\]]+)(.*)$/);
      if (!fieldMatch) continue;

      const fieldName = fieldMatch[1];
      const fieldType = fieldMatch[2];
      const attributesStr = fieldMatch[3] ? fieldMatch[3].trim() : '';

      const isArray = fieldType.endsWith('[]');
      const cleanType = fieldType.replace('?', '').replace('[]', '');

      // Check if it is a relation field
      if (modelNames.has(cleanType) || isArray) {
        // If it defines a relation
        if (attributesStr.includes('@relation')) {
          const relationMatch = attributesStr.match(/@relation\(\s*fields\s*:\s*\[\s*([^\]]+)\s*\]\s*,\s*references\s*:\s*\[\s*([^\]]+)\s*\]\s*\)/);
          if (relationMatch) {
            const localFields = relationMatch[1].split(',').map((f: string) => f.trim());
            const foreignFields = relationMatch[2].split(',').map((f: string) => f.trim());
            foreignKeys.push(`  FOREIGN KEY (${localFields.join(', ')}) REFERENCES ${cleanType}(${foreignFields.join(', ')})`);
          }
        }
        continue; // Don't add relation field as a column
      }

      // Map scalar types
      let sqlType = 'TEXT';
      switch (cleanType) {
        case 'Int':
          sqlType = 'INTEGER';
          break;
        case 'BigInt':
          sqlType = 'BIGINT';
          break;
        case 'Float':
          sqlType = 'DOUBLE PRECISION';
          break;
        case 'Decimal':
          sqlType = 'DECIMAL';
          break;
        case 'Boolean':
          sqlType = 'BOOLEAN';
          break;
        case 'DateTime':
          sqlType = 'TIMESTAMP';
          break;
        case 'Json':
          sqlType = 'JSON';
          break;
        case 'Bytes':
          sqlType = 'BLOB';
          break;
        case 'String':
          sqlType = 'VARCHAR(255)';
          break;
        default:
          if (enums.has(cleanType)) {
            sqlType = 'VARCHAR(50)';
          }
          break;
      }

      const colConstraints: string[] = [];
      const isNullable = fieldType.includes('?');

      if (attributesStr.includes('@id')) {
        colConstraints.push('PRIMARY KEY');
      } else {
        if (!isNullable) {
          colConstraints.push('NOT NULL');
        }
        if (attributesStr.includes('@unique')) {
          colConstraints.push('UNIQUE');
        }
      }

      // Default values
      if (attributesStr.includes('@default(')) {
        const defaultStart = attributesStr.indexOf('@default(');
        if (defaultStart !== -1) {
          let openParens = 1;
          let i = defaultStart + 9;
          let val = '';
          while (i < attributesStr.length && openParens > 0) {
            const char = attributesStr[i];
            if (char === '(') openParens++;
            else if (char === ')') openParens--;
            
            if (openParens > 0) {
              val += char;
            }
            i++;
          }
          val = val.trim();
          if (val === 'autoincrement()') {
            if (!colConstraints.includes('AUTOINCREMENT')) {
              colConstraints.push('AUTOINCREMENT');
            }
          } else if (val === 'now()') {
            colConstraints.push('DEFAULT CURRENT_TIMESTAMP');
          } else if (val === 'true' || val === 'false') {
            colConstraints.push(`DEFAULT ${val}`);
          } else if (val.startsWith('"') && val.endsWith('"')) {
            colConstraints.push(`DEFAULT ${val.replace(/"/g, "'")}`);
          } else if (val === 'uuid()' || val === 'cuid()') {
            colConstraints.push(`DEFAULT (${val})`);
          } else if (!isNaN(Number(val)) && val !== '') {
            colConstraints.push(`DEFAULT ${val}`);
          } else {
            colConstraints.push(`DEFAULT '${val}'`);
          }
        }
      }

      columns.push(`  ${fieldName} ${sqlType}${colConstraints.length ? ' ' + colConstraints.join(' ') : ''}`);
    }

    ddl += `CREATE TABLE ${modelName} (\n`;
    const allDefs = [...columns, ...foreignKeys];
    ddl += allDefs.join(',\n');
    ddl += '\n);\n\n';
  });

  return ddl;
}
