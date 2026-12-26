"use strict";

/**
 * Small SQLite document store used by PhoenixBot's model layer.
 *
 * Documents are stored as JSON with an indexed primary key. Keeping the model
 * interface close to the old document API lets commands and dashboard routes
 * migrate without changing their business logic all at once.
 *
 * Requires Node.js 22.13+ (node:sqlite).
 */
const { DatabaseSync } = require("node:sqlite");
const path = require("node:path");
const fs = require("node:fs");

let db;

const getDatabase = () => {
  if (db) return db;
  const filename = process.env.SQLITE_PATH || path.join(process.cwd(), "data", "phoenixbot.sqlite");
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS documents (
      collection TEXT NOT NULL,
      id TEXT NOT NULL,
      data TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (collection, id)
    );
    CREATE INDEX IF NOT EXISTS documents_collection ON documents(collection);
    CREATE UNIQUE INDEX IF NOT EXISTS levelmember_guild_user ON documents(collection, json_extract(data, '$.guildId'), json_extract(data, '$.userId')) WHERE collection IN ('levelmembers', 'levelmembersStaging');
    CREATE UNIQUE INDEX IF NOT EXISTS case_guild_caseid ON documents(collection, json_extract(data, '$.guildId'), json_extract(data, '$.caseId')) WHERE collection IN ('cases', 'casesStaging');
    CREATE INDEX IF NOT EXISTS dashboard_audit_guild_date ON documents(collection, json_extract(data, '$.guildId'), json_extract(data, '$.createdAt')) WHERE collection IN ('dashboardaudits', 'dashboardauditsStaging');
    CREATE TABLE IF NOT EXISTS scheduled_jobs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      payload TEXT NOT NULL,
      due_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS scheduled_jobs_due ON scheduled_jobs(due_at);
  `);
  return db;
};

const clone = (value) => value == null ? value : JSON.parse(JSON.stringify(value));
const resolveDefaults = (value) => {
  if (typeof value === "function") return value();
  if (Array.isArray(value)) return value.map(resolveDefaults);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveDefaults(item)]));
  return value;
};
const idOf = (doc) => String(doc?._id ?? doc?.id ?? "");
const getPath = (obj, pathName) => pathName.split(".").reduce((v, k) => v == null ? undefined : v[k], obj);
const setPath = (obj, pathName, value) => {
  const parts = pathName.split(".");
  const key = parts.pop();
  const target = parts.reduce((v, k) => v[k] ??= {}, obj);
  target[key] = value;
};
const unsetPath = (obj, pathName) => {
  const parts = pathName.split(".");
  const key = parts.pop();
  const target = parts.reduce((v, k) => v?.[k], obj);
  if (target) delete target[key];
};

const matchesValue = (actual, expected) => {
  if (expected && typeof expected === "object" && !Array.isArray(expected)) {
    return Object.entries(expected).every(([op, value]) => {
      switch (op) {
        case "$gt": return actual > value;
        case "$gte": return actual >= value;
        case "$lt": return actual < value;
        case "$lte": return actual <= value;
        case "$ne": return actual !== value;
        case "$in": return Array.isArray(actual) ? actual.some((item) => value.includes(item)) : value.includes(actual);
        case "$nin": return Array.isArray(actual) ? actual.every((item) => !value.includes(item)) : !value.includes(actual);
        case "$exists": return value ? actual !== undefined : actual === undefined;
        case "$regex": return new RegExp(value, expected.$options || "").test(String(actual ?? ""));
        default: return false;
      }
    });
  }
  if (Array.isArray(actual)) return actual.includes(expected);
  return actual === expected;
};

const matches = (doc, filter = {}) => Object.entries(filter).every(([key, value]) => {
  if (key === "$or") return value.some((part) => matches(doc, part));
  if (key === "$and") return value.every((part) => matches(doc, part));
  return matchesValue(getPath(doc, key), value);
});

const applyUpdate = (doc, update = {}, inserting = false) => {
  const operators = Object.keys(update).some((key) => key.startsWith("$"));
  if (!operators) return Object.assign(doc, clone(update));
  for (const [op, values] of Object.entries(update)) {
    if (op === "$set" || (op === "$setOnInsert" && inserting)) {
      for (const [key, value] of Object.entries(values)) setPath(doc, key, clone(value));
    } else if (op === "$unset") {
      for (const key of Object.keys(values)) unsetPath(doc, key);
    } else if (op === "$max") {
      for (const [key, value] of Object.entries(values)) { const current = getPath(doc, key); if (current === undefined || current < value) setPath(doc, key, value); }
    } else if (op === "$inc") {
      for (const [key, value] of Object.entries(values)) setPath(doc, key, Number(getPath(doc, key) || 0) + value);
    } else if (op === "$push") {
      for (const [key, value] of Object.entries(values)) {
        const current = getPath(doc, key) || [];
        setPath(doc, key, [...current, ...(value?.$each || [value])]);
      }
    } else if (op === "$addToSet") {
      for (const [key, value] of Object.entries(values)) {
        const current = getPath(doc, key) || [];
        const additions = value?.$each || [value];
        setPath(doc, key, [...current, ...additions.filter((item) => !current.some((existing) => JSON.stringify(existing) === JSON.stringify(item)))]);
      }
    } else if (op === "$pull") {
      for (const [key, value] of Object.entries(values)) {
        const current = getPath(doc, key) || [];
        setPath(doc, key, current.filter((item) => !matchesValue(item, value)));
      }
    }
  }
  return doc;
};

class Query {
  constructor(model, filter = {}, mode = "many", update = null, options = {}) {
    this.model = model;
    this.filter = filter;
    this.mode = mode;
    this.update = update;
    this.options = options;
    this.sortSpec = null;
    this.offset = 0;
    this.max = Infinity;
    this.projection = null;
  }
  sort(spec) { this.sortSpec = spec; return this; }
  skip(value) { this.offset = Math.max(0, Number(value) || 0); return this; }
  limit(value) { this.max = Math.max(0, Number(value) || 0); return this; }
  select(fields) { this.projection = String(fields).split(/\\s+/).filter(Boolean); return this; }
  lean() { return this; }
  cacheQuery() { return this; }
  then(resolve, reject) { return this.exec().then(resolve, reject); }
  catch(reject) { return this.exec().catch(reject); }
  async exec() {
    const rows = this.model._all().filter((doc) => matches(doc, this.filter));
    if (this.mode === "count") return rows.length;
    if (this.mode === "update") return this.model._updateRows(rows, this.filter, this.update, this.options);
    if (this.mode === "deleteOne") return this.model._deleteRows(rows.slice(0, 1));
    if (this.mode === "deleteMany") return this.model._deleteRows(rows);
    if (this.mode === "findOneAndUpdate") {
      let doc = rows[0];
      if (!doc && this.options.upsert) {
        doc = applyUpdate(this.model._defaults(this.filter), this.update, true);
        return this.model._save(doc);
      }
      if (!doc) return null;
      return this.model._save(applyUpdate(doc, this.update));
    }
    if (this.mode === "findOneAndDelete") return rows[0] ? (this.model._delete(rows[0]._id), rows[0]) : null;
    if (this.mode === "findByIdAndDelete") return rows[0] ? (this.model._delete(rows[0]._id), rows[0]) : null;
    if (this.sortSpec) {
      const entries = Object.entries(this.sortSpec);
      rows.sort((a, b) => {
        for (const [key, direction] of entries) {
          const av = getPath(a, key), bv = getPath(b, key);
          if (av < bv) return -1 * direction;
          if (av > bv) return 1 * direction;
        }
        return 0;
      });
    }
    const selected = this.mode === "one" ? rows.slice(0, 1) : rows.slice(this.offset, this.offset + this.max);
    const result = selected.map((doc) => this.projection
      ? Object.fromEntries(this.projection.filter((key) => getPath(doc, key) !== undefined).map((key) => [key, getPath(doc, key)]).concat([["_id", doc._id]]))
      : doc);
    const attach = (doc) => doc ? Object.assign(doc, { set: (values) => Object.assign(doc, clone(values)), save: async () => this.model._save(doc), deleteOne: async () => ({ acknowledged: true, deletedCount: this.model._delete(doc._id) }) }) : null;
    return this.mode === "one" ? attach(result[0] ?? null) : result.map(attach);
  }
}

const createModel = (collection, defaults = {}) => {
  const model = {
    collection,
    _all() {
      return getDatabase().prepare("SELECT data FROM documents WHERE collection = ?").all(collection).map((row) => JSON.parse(row.data));
    },
    _defaults(filter = {}) { return { ...resolveDefaults(defaults), ...clone(filter), _id: idOf(filter) || require("node:crypto").randomUUID() }; },
    _save(doc) {
      const value = clone(doc);
      value._id ||= require("node:crypto").randomUUID();
      getDatabase().prepare("INSERT INTO documents(collection,id,data,updated_at) VALUES(?,?,?,unixepoch()) ON CONFLICT(collection,id) DO UPDATE SET data=excluded.data, updated_at=unixepoch()").run(collection, String(value._id), JSON.stringify(value));
      return value;
    },
    _delete(id) { return getDatabase().prepare("DELETE FROM documents WHERE collection=? AND id=?").run(collection, String(id)).changes; },
    _deleteRows(rows) { let deletedCount = 0; for (const row of rows) deletedCount += this._delete(row._id); return { acknowledged: true, deletedCount }; },
    _updateRows(rows, filter, update, options) {
      if (!rows.length && options.upsert) {
        const doc = applyUpdate(this._defaults(filter), update, true);
        this._save(doc);
        return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
      }
      for (const row of rows) this._save(applyUpdate(row, update));
      return { acknowledged: true, matchedCount: rows.length, modifiedCount: rows.length, upsertedCount: 0 };
    },
    findById(id) { return new Query(this, { _id: String(id) }, "one"); },
    find(filter = {}) { return new Query(this, filter, "many"); },
    findOne(filter = {}) { return new Query(this, filter, "one"); },
    countDocuments(filter = {}) { return new Query(this, filter, "count"); },
    updateOne(filter, update, options = {}) { return new Query(this, filter, "update", update, options); },
    updateMany(filter, update, options = {}) { return new Query(this, filter, "update", update, options); },
    deleteOne(filter) { return new Query(this, filter, "deleteOne"); },
    deleteMany(filter) { return new Query(this, filter, "deleteMany"); },
    findOneAndUpdate(filter, update, options = {}) { return new Query(this, filter, "findOneAndUpdate", update, options); },
    findOneAndDelete(filter) { return new Query(this, filter, "findOneAndDelete"); },
    findByIdAndDelete(id) { return new Query(this, { _id: String(id) }, "findByIdAndDelete"); },
    findByIdAndUpdate(id, update, options = {}) { return new Query(this, { _id: String(id) }, "findOneAndUpdate", update, options); },
    async create(input) { return this._save({ ...resolveDefaults(defaults), ...clone(input), _id: input._id || require("node:crypto").randomUUID() }); },
    async deleteById(id) { return { acknowledged: true, deletedCount: this._delete(id) }; },
  };
  return model;
};

const close = () => {
  if (db) { db.close(); db = undefined; }
};

module.exports = { getDatabase, createModel, close, matches, applyUpdate };
