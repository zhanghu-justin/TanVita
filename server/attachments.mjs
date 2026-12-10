import { randomUUID } from "node:crypto";

const docxType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const maxBytes = 5 * 1024 * 1024;

function errorResponse(error, status) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function downloadAttachment(db, id) {
  const file = (await db.query("SELECT filename, content FROM task_attachments WHERE id=$1", [id])).rows[0];
  if (!file) return errorResponse("附件不存在。", 404);
  return new Response(file.content, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": docxType,
      "Content-Disposition": "attachment; filename=\"attachment.docx\"; filename*=UTF-8''" +
        encodeURIComponent(file.filename).replace(/[!'()*]/g, char => "%" + char.charCodeAt(0).toString(16)),
    },
  });
}

export async function uploadAttachment(db, request, params) {
  const taskId = params.get("task") ?? "";
  const filename = params.get("name")?.normalize("NFC") ?? "";
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(taskId) || !/^[^\\/\p{Cc}\p{Cs}]{1,115}\.docx$/iu.test(filename)) {
    return errorResponse("请为有效任务选择一个 Word .docx 文件。", 400);
  }
  if (request.headers.get("content-type") !== docxType || !request.body) {
    return errorResponse("请上传 Word .docx 文件。", 415);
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
      return errorResponse("Word 附件须小于或等于 5 MB。", 413);
    }
    chunks.push(value);
  }
  const content = Buffer.concat(chunks, size);
  if (content.length < 4 || content.readUInt32LE(0) !== 0x04034b50) {
    return errorResponse("文件不是有效的 Word .docx 文档。", 400);
  }
  try {
    await db.query(`
      INSERT INTO task_attachments (id, task_id, filename, content) VALUES ($1,$2,$3,$4)
      ON CONFLICT (task_id, filename) DO UPDATE SET content=excluded.content
    `, [randomUUID(), taskId, filename, content]);
  } catch (error) {
    if (error.code === "23503") return errorResponse("任务不存在。", 404);
    throw error;
  }
  return Response.json({ ok: true }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
