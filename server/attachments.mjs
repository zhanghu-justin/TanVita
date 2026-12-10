import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

const formats = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  zip: "application/zip",
};

function extension(filename) {
  return filename.split(".").at(-1)?.toLowerCase();
}

function matchesFormat(kind, content) {
  const signatures = {
    docx: "504b0304", zip: "504b0304", pdf: "255044462d", jpg: "ffd8ff", jpeg: "ffd8ff", png: "89504e470d0a1a0a",
  };
  return content.subarray(0, 8).toString("hex").startsWith(signatures[kind]);
}

function errorResponse(error, status) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function seedPlanningAttachments(client) {
  const directory = path.join(process.cwd(), "private", "board-attachments");
  for (const [taskId, filename] of [
    ["travel-overview", "Tanvita整体行程规划v1.docx"],
    ["publicity-emblem", "透明格式 队徽(1).zip"],
    ["publicity-emblem", "队徽(1).zip"],
  ]) {
    const existing = await client.query("SELECT 1 FROM task_attachments WHERE task_id=$1 AND filename=$2", [taskId, filename]);
    if (existing.rowCount) continue;
    let content;
    try {
      content = await readFile(path.join(directory, filename));
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    await client.query(`INSERT INTO task_attachments (id,task_id,filename,content)
      VALUES ($1,$2,$3,$4) ON CONFLICT (task_id,filename) DO NOTHING`, [randomUUID(), taskId, filename, content]);
  }
}

export async function downloadAttachment(db, id, preview) {
  const file = (await db.query("SELECT filename, content FROM task_attachments WHERE id=$1", [id])).rows[0];
  if (!file) return errorResponse("附件不存在。", 404);
  const kind = extension(file.filename);
  const inline = preview && ["pdf", "jpg", "jpeg", "png"].includes(kind);
  return new Response(file.content, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": formats[kind] ?? "application/octet-stream",
      "Content-Disposition": (inline ? "inline" : "attachment") + "; filename*=UTF-8''" +
        encodeURIComponent(file.filename).replace(/[!'()*]/g, char => "%" + char.charCodeAt(0).toString(16)),
    },
  });
}

export async function uploadAttachment(db, request, params, replace = true) {
  const taskId = params.get("task") ?? "";
  const filename = params.get("name")?.normalize("NFC") ?? "";
  const kind = extension(filename);
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(taskId) || !/^[^\\/\p{Cc}\p{Cs}]{1,120}$/u.test(filename) || !Object.hasOwn(formats, kind)) {
    return errorResponse("请选择任务和支持的附件格式。", 400);
  }
  if (request.headers.get("content-type") !== formats[kind] || !request.body) {
    return errorResponse("请上传 Word、PDF、JPG、PNG 或 ZIP 文件。", 415);
  }
  const reader = request.body.getReader();
  const chunks = [];
  const limitMB = kind === "zip" ? 10 : 5;
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limitMB * 1024 * 1024) {
      await reader.cancel();
      return errorResponse(`单份附件须小于或等于 ${limitMB} MB。`, 413);
    }
    chunks.push(value);
  }
  const content = Buffer.concat(chunks, size);
  if (!matchesFormat(kind, content)) {
    return errorResponse("文件内容和扩展名不匹配。", 400);
  }
  try {
    const result = await db.query(`
      INSERT INTO task_attachments (id, task_id, filename, content) VALUES ($1,$2,$3,$4)
      ON CONFLICT (task_id, filename) ${replace ? "DO UPDATE SET content=excluded.content" : "DO UPDATE SET content=excluded.content WHERE task_attachments.content=excluded.content"}
    `, [randomUUID(), taskId, filename, content]);
    if (!result.rowCount) return errorResponse("同名附件已存在，请改名后上传。", 409);
  } catch (error) {
    if (error.code === "23503") return errorResponse("任务不存在。", 404);
    throw error;
  }
  return Response.json({ ok: true }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
