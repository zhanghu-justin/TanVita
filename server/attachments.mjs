import { randomUUID } from "node:crypto";

const formats = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};

function extension(filename) {
  return filename.split(".").at(-1)?.toLowerCase();
}

function matchesFormat(kind, content) {
  const signatures = {
    docx: "504b0304", pdf: "255044462d", jpg: "ffd8ff", jpeg: "ffd8ff", png: "89504e470d0a1a0a",
  };
  return content.subarray(0, 8).toString("hex").startsWith(signatures[kind]);
}
const maxBytes = 5 * 1024 * 1024;

function errorResponse(error, status) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function downloadAttachment(db, id, preview) {
  const file = (await db.query("SELECT filename, content FROM task_attachments WHERE id=$1", [id])).rows[0];
  if (!file) return errorResponse("附件不存在。", 404);
  const kind = extension(file.filename);
  const inline = preview && kind !== "docx";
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
    return errorResponse("请选择任务和支持的 Word、PDF 或图片文件。", 400);
  }
  if (request.headers.get("content-type") !== formats[kind] || !request.body) {
    return errorResponse("请上传 Word、PDF、JPG 或 PNG 文件。", 415);
  }
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return errorResponse("单份附件须小于或等于 5 MB。", 413);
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
