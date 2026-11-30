import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentFile = fileURLToPath(import.meta.url);
const currentDirectory = path.dirname(currentFile);

const databasePath = path.resolve(
  currentDirectory,
  "../../chatbot.db"
);


const db = new Database(databasePath);

db.pragma("foreign_keys = ON");

const schemaPath = path.join(currentDirectory, "schema.sql");
const schema = fs.readFileSync(schemaPath, "utf-8");

db.exec(schema);

console.log("Database connected successfully!");

export default db;