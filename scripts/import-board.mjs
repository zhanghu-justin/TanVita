import { readFile } from "node:fs/promises";
import { closeDatabase, database, importBoard } from "../server/database.mjs";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node --env-file=.env.local scripts/import-board.mjs /path/to/board.json");
  process.exitCode = 1;
} else {
  try {
    const snapshot = JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
    const imported = await importBoard(await database(), snapshot);
    console.log(imported ? "看板已导入。" : "此数据库已导入过看板。");
  } catch (error) {
    console.error("导入失败。请检查数据库设置和看板文件。", error.code ?? error.name);
    process.exitCode = 1;
  } finally {
    await closeDatabase();
  }
}
