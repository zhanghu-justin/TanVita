import { cp, mkdir } from "node:fs/promises";

const output = new URL("../public/preview-vendor/", import.meta.url);
await mkdir(output, { recursive: true });
for (const [source, destination] of [
  ["jszip/dist/jszip.min.js", "jszip.min.js"],
  ["docx-preview/dist/docx-preview.min.js", "docx-preview.min.js"],
  ["pdfjs-dist/legacy/build/pdf.mjs", "pdf.mjs"],
  ["pdfjs-dist/legacy/build/pdf.worker.mjs", "pdf.worker.mjs"],
  ...["cmaps", "standard_fonts", "wasm", "iccs"].map(folder => ["pdfjs-dist/" + folder, folder]),
]) {
  await cp(new URL("../node_modules/" + source, import.meta.url), new URL(destination, output), { recursive: true });
}
