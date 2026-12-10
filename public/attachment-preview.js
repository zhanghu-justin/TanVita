const byId = id => document.getElementById(id);
const status = byId("preview-status");
const output = byId("document-view");
const vendor = "/preview-vendor/";

function showImage(blob, name) {
  const img = document.createElement("img");
  img.alt = name;
  img.src = URL.createObjectURL(blob);
  window.addEventListener("pagehide", () => URL.revokeObjectURL(img.src), { once: true });
  output.append(img);
  return img.decode();
}

async function showPdf(blob) {
  const pdfjs = await import(vendor + "pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = vendor + "pdf.worker.mjs";
  const pdf = await pdfjs.getDocument({
    data: await blob.arrayBuffer(), isEvalSupported: false,
    cMapUrl: vendor + "cmaps/", cMapPacked: true,
    standardFontDataUrl: vendor + "standard_fonts/",
    wasmUrl: vendor + "wasm/", iccUrl: vendor + "iccs/",
  }).promise;
  let number = 1;
  const previous = byId("previous");
  const next = byId("next");
  const canvas = document.createElement("canvas");
  output.append(canvas);
  async function renderPage(step) {
    number += step;
    previous.disabled = true;
    next.disabled = true;
    try {
      const page = await pdf.getPage(number);
      const baseWidth = page.getViewport({ scale: 1 }).width;
      const scale = Math.min(2.4, Math.min(1000, Math.max(240, output.clientWidth - 24)) / baseWidth * Math.min(devicePixelRatio || 1, 2));
      const viewport = page.getViewport({ scale });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      canvas.style.width = Math.min(1000, viewport.width / Math.min(devicePixelRatio || 1, 2)) + "px";
      canvas.setAttribute("aria-label", "PDF 第 " + number + " 页");
      await page.render({ canvas, viewport }).promise;
      byId("page-number").textContent = number + " / " + pdf.numPages;
    } finally {
      previous.disabled = number <= 1;
      next.disabled = number >= pdf.numPages;
    }
  }
  const turn = step => renderPage(step).catch(() => {
    status.hidden = false;
    status.textContent = "此页暂时无法显示，可以下载原件。";
  });
  previous.addEventListener("click", () => turn(-1));
  next.addEventListener("click", () => turn(1));
  byId("pdf-pager").hidden = false;
  await renderPage(0);
}

async function open() {
  const id = new URLSearchParams(location.search).get("id");
  if (!id || !/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new Error("附件链接无效。");
  const url = "/api/attachment?id=" + encodeURIComponent(id);
  const response = await fetch(url + "&view=1", { cache: "no-store" });
  if (response.status === 401) throw new Error("请返回看板登录，再打开附件。");
  if (!response.ok) throw new Error("暂时无法读取附件。");
  const label = response.headers.get("content-disposition")?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const name = label ? decodeURIComponent(label) : "附件";
  byId("filename").textContent = name;
  document.title = name + " · TanVita";
  const download = byId("download");
  download.href = url;
  download.hidden = false;
  const blob = await response.blob();

  try {
    if (blob.type === "application/pdf") await showPdf(blob);
    else if (blob.type.startsWith("image/")) await showImage(blob, name);
    else await window.docx.renderAsync(blob, output, undefined, {
      renderAltChunks: false, renderComments: false,
    });
    status.hidden = true;
  } catch {
    status.textContent = "预览暂时无法显示，可以下载原件。";
  }
}

open().catch(error => { status.textContent = error.message; });
