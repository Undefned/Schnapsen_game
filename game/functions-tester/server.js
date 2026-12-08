const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const { Pool } = require("pg");

const ROOT = __dirname;
const PORT = Number(process.env.APP_PORT || 3000);
const descriptions = JSON.parse(
  fs.readFileSync(path.join(ROOT, "function-descriptions.json"), "utf8")
);

const pool = new Pool({
  host: process.env.PGHOST || "postgres",
  port: Number(process.env.PGPORT || 55432),
  database: process.env.PGDATABASE || "schnapsen_66",
  user: process.env.PGUSER || "gameuser",
  password: process.env.PGPASSWORD || "schnapsen_demo",
  application_name: "schnapsen-local-function-console",
  max: 4,
  connectionTimeoutMillis: 5000,
});

function isAuthorized(request, response) {
  const expectedUser = process.env.TESTER_AUTH_USER;
  const expectedPassword = process.env.TESTER_AUTH_PASSWORD;
  if (!expectedUser || !expectedPassword) return true;

  const header = request.headers.authorization || "";
  const encodedCredentials = header.startsWith("Basic ") ? header.slice(6) : "";
  let credentials = "";
  try {
    credentials = Buffer.from(encodedCredentials, "base64").toString("utf8");
  } catch {}
  const separator = credentials.indexOf(":");
  const user = separator >= 0 ? credentials.slice(0, separator) : "";
  const password = separator >= 0 ? credentials.slice(separator + 1) : "";
  if (user === expectedUser && password === expectedPassword) return true;

  response.writeHead(401, {
    "WWW-Authenticate": 'Basic realm="Schnapsen Function Tester", charset="UTF-8"',
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify({ error: "Authentication required" }));
  return false;
}

const staticFiles = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/editor.bundle.js": ["editor.bundle.js", "text/javascript; charset=utf-8"],
};

function pgArray(value) {
  if (Array.isArray(value)) return value;
  if (value === null || value === undefined || value === "{}") return [];
  if (typeof value === "string") {
    return value
      .replace(/^\{/, "")
      .replace(/\}$/, "")
      .split(",")
      .map((item) => item.replace(/^"|"$/g, ""))
      .filter(Boolean);
  }
  return [];
}

function splitSqlStatements(sql) {
  const statements = [];
  let start = 0;
  let index = 0;
  let quote = null;
  let dollarTag = null;
  let lineComment = false;
  let blockComment = false;

  while (index < sql.length) {
    const character = sql[index];
    const next = sql[index + 1];

    if (lineComment) {
      if (character === "\n" || character === "\r") lineComment = false;
      index += 1;
      continue;
    }
    if (blockComment) {
      if (character === "*" && next === "/") {
        blockComment = false;
        index += 2;
      } else index += 1;
      continue;
    }
    if (dollarTag) {
      if (sql.startsWith(dollarTag, index)) {
        index += dollarTag.length;
        dollarTag = null;
      } else index += 1;
      continue;
    }
    if (quote) {
      if (character === quote && sql[index + 1] === quote) {
        index += 2;
      } else if (character === quote) {
        quote = null;
        index += 1;
      } else index += 1;
      continue;
    }
    if (character === "-" && next === "-") {
      lineComment = true;
      index += 2;
      continue;
    }
    if (character === "/" && next === "*") {
      blockComment = true;
      index += 2;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      index += 1;
      continue;
    }
    if (character === "$" && sql.slice(index).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/)) {
      dollarTag = sql.slice(index).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/)[0];
      index += dollarTag.length;
      continue;
    }
    if (character === ";") {
      const statement = sql.slice(start, index).trim();
      if (statement) statements.push(statement);
      start = index + 1;
    }
    index += 1;
  }

  const finalStatement = sql.slice(start).trim();
  if (finalStatement) statements.push(finalStatement);
  return statements;
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(value));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 64 * 1024) {
        reject(new Error("Request body is too large"));
        request.destroy();
      }
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        reject(new Error("Request body must be valid JSON"));
      }
    });
    request.on("error", reject);
  });
}

async function getFunctions() {
  const result = await pool.query(`
    SELECT
      p.proname AS name,
      pg_get_function_identity_arguments(p.oid) AS identity_arguments,
      pg_get_function_result(p.oid) AS return_type,
      COALESCE(p.proargnames, ARRAY[]::TEXT[]) AS argument_names,
      COALESCE(p.proargmodes, ARRAY[]::"char"[]) AS argument_modes,
      ARRAY(
        SELECT format_type(arg_type, NULL)
        FROM unnest(p.proargtypes) WITH ORDINALITY AS argument_type(arg_type, ordinality)
        ORDER BY ordinality
      ) AS argument_types,
      p.pronargs AS argument_count
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'schnapsen'
      AND p.prokind = 'f'
    ORDER BY p.proname, pg_get_function_identity_arguments(p.oid)
  `);

  return result.rows.filter((row) => Object.prototype.hasOwnProperty.call(descriptions, row.name)).map((row) => {
    const inputIndexes = [];
    const modes = pgArray(row.argument_modes);
    const argumentNamesFromDatabase = pgArray(row.argument_names);
    const argumentTypesFromDatabase = pgArray(row.argument_types);
    if (modes.length === 0) {
      for (let index = 0; index < row.argument_count; index += 1) inputIndexes.push(index);
    } else {
      modes.forEach((mode, index) => {
        if (mode === "i" || mode === "b" || mode === "v") inputIndexes.push(index);
      });
    }

    const argumentNames = inputIndexes.map((index, argumentIndex) =>
      argumentNamesFromDatabase[index] || `arg${argumentIndex + 1}`
    );
    const argumentTypes = inputIndexes.map((index) => argumentTypesFromDatabase[index] || "unknown");
    const description = descriptions[row.name] || {};

    return {
      name: row.name,
      signature: `schnapsen.${row.name}(${row.identity_arguments})`,
      identityArguments: row.identity_arguments,
      returnType: row.return_type,
      argumentNames,
      argumentTypes,
      argumentCount: argumentNames.length,
      title: description.title || row.name,
      description: description.description || "Описание для этой функции ещё не добавлено.",
      examples: description.examples || [],
      mutates: description.mutates !== false,
    };
  });
}

async function executeFunction(body) {
  const name = body?.name;
  const args = body?.args;
  if (typeof name !== "string" || !/^[a-z_][a-z0-9_]*$/.test(name)) {
    throw Object.assign(new Error("Invalid function name"), { status: 400 });
  }
  if (!Object.prototype.hasOwnProperty.call(descriptions, name)) {
    throw Object.assign(new Error("Function is not available in this console"), { status: 404 });
  }
  if (!Array.isArray(args) || args.length > 32) {
    throw Object.assign(new Error("Arguments must be an array"), { status: 400 });
  }

  const signatures = await pool.query(`
    SELECT p.oid, p.pronargs, pg_get_function_identity_arguments(p.oid) AS identity_arguments
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'schnapsen'
      AND p.proname = $1
      AND p.prokind = 'f'
      AND p.pronargs = $2
    ORDER BY p.oid
  `, [name, args.length]);

  if (signatures.rowCount === 0) {
    throw Object.assign(new Error("Function or argument count not found"), { status: 404 });
  }
  if (signatures.rowCount > 1) {
    throw Object.assign(new Error("Overloaded function is ambiguous; select an exact signature"), { status: 409 });
  }

  const placeholders = args.map((_, index) => `$${index + 1}`).join(", ");
  const query = `SELECT schnapsen.${name}(${placeholders}) AS result`;
  const result = await pool.query(query, args);
  return {
    query,
    result: result.rows[0]?.result ?? null,
    rowCount: result.rowCount,
  };
}

async function executeSql(body) {
  const sql = body?.sql;
  if (typeof sql !== "string" || !sql.trim()) {
    throw Object.assign(new Error("Введите SQL-запрос"), { status: 400 });
  }
  if (sql.length > 100_000) {
    throw Object.assign(new Error("SQL-запрос слишком большой (лимит 100 КБ)"), { status: 413 });
  }
  const sourceStatements = splitSqlStatements(sql);

  const client = await pool.connect();
  let failed = false;
  const notices = [];
  const onNotice = (notice) => {
    notices.push({
      severity: notice.severity,
      code: notice.code,
      message: notice.message,
      detail: notice.detail || null,
      hint: notice.hint || null,
    });
  };
  client.on("notice", onNotice);
  try {
    await client.query("SET statement_timeout = '30s'");
    const results = await client.query(sql);
    const statements = Array.isArray(results) ? results : [results];
    return {
      notices,
      results: statements.map((result) => ({
        sql: sourceStatements[statements.indexOf(result)] || "",
        command: result.command,
        rowCount: result.rowCount,
        fields: result.fields.map((field) => ({ name: field.name, dataTypeID: field.dataTypeID })),
        rows: result.rows,
      })),
    };
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    client.removeListener("notice", onNotice);
    try {
      if (failed) await client.query("ROLLBACK");
      await client.query("RESET statement_timeout");
    } catch {}
    client.release();
  }
}

const server = http.createServer(async (request, response) => {
  if (!isAuthorized(request, response)) return;
  const url = new URL(request.url, `http://${request.headers.host || "127.0.0.1"}`);

  if (request.method === "GET" && url.pathname === "/api/health") {
    try {
      const result = await pool.query("SELECT current_database() AS database, current_user AS user");
      return sendJson(response, 200, { ok: true, ...result.rows[0] });
    } catch (error) {
      return sendJson(response, 503, { ok: false, error: error.message });
    }
  }

  if (request.method === "GET" && url.pathname === "/api/functions") {
    try {
      return sendJson(response, 200, { functions: await getFunctions() });
    } catch (error) {
      return sendJson(response, 503, { error: error.message });
    }
  }

  if (request.method === "POST" && url.pathname === "/api/execute") {
    try {
      const body = await readJson(request);
      return sendJson(response, 200, await executeFunction(body));
    } catch (error) {
      return sendJson(response, error.status || 400, { error: error.message });
    }
  }

  if (request.method === "POST" && url.pathname === "/api/sql") {
    try {
      const body = await readJson(request);
      return sendJson(response, 200, await executeSql(body));
    } catch (error) {
      return sendJson(response, error.status || 400, { error: error.message, code: error.code });
    }
  }

  const staticFile = staticFiles[url.pathname];
  if (request.method === "GET" && staticFile) {
    const [filename, contentType] = staticFile;
    response.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    return fs.createReadStream(path.join(ROOT, "web", filename)).pipe(response);
  }

  return sendJson(response, 404, { error: "Not found" });
});

const HOST = process.env.APP_HOST || "0.0.0.0";
server.listen(PORT, HOST, () => {
  console.log(`Schnapsen function console: http://${HOST}:${PORT}`);
  console.log("PostgreSQL credentials stay in this process.");
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    server.close();
    await pool.end();
    process.exit(0);
  });
}
