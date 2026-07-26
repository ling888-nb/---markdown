import { useCallback, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import mammoth from "mammoth";
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  Check,
  ChevronDown,
  Clipboard,
  Download,
  FileText,
  FolderOpen,
  Info,
  LoaderCircle,
  PanelLeftClose,
  RotateCcw,
  ScanText,
  Sparkles,
  UploadCloud,
  X,
} from "lucide-react";

GlobalWorkerOptions.workerSrc = pdfWorker;

type ConvertStatus = "idle" | "converting" | "done" | "error";

type DocumentMeta = {
  name: string;
  size: string;
  pages: string;
  type: string;
};

const ACCEPTED_EXTENSIONS = ["pdf", "docx", "txt", "md", "html", "htm"];

const starterMarkdown = `# 欢迎使用墨记

把 **PDF、DOCX 或 TXT** 文档拖进这里，即可在浏览器中转换为 Markdown。

## 转换说明

- PDF：提取可选择的文字内容，并按页面顺序整理。
- DOCX：保留标题、列表、链接等常见富文本结构。
- 全程本地处理，文件不会上传到服务器。

> 扫描版 PDF 没有内嵌文字层时，需要先进行 OCR 识别。
`;

function readableBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function nameWithoutExtension(name: string) {
  return name.replace(/\.[^.]+$/, "") || "document";
}

function cleanMarkdown(markdown: string) {
  return markdown
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

// Repair common UTF-8-as-single-byte mojibake without depending on the terminal code page.
function repairCommonMojibake(value: string) {
  return value.replace(/[\u0000-\u00ff]+/g, (chunk) => {
    if (!/[\u00c3\u00c2]/.test(chunk)) return chunk;
    const bytes = Uint8Array.from(chunk, (character) => character.codePointAt(0) ?? 0);
    const repaired = new TextDecoder("utf-8").decode(bytes);
    return repaired.includes("\ufffd") ? chunk : repaired;
  });
}

async function readTextFile(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  if (!utf8.includes("\ufffd")) return repairCommonMojibake(utf8);

  try {
    const gb18030 = new TextDecoder("gb18030").decode(bytes);
    const utf8Invalid = (utf8.match(/\ufffd/g) ?? []).length;
    const gbInvalid = (gb18030.match(/\ufffd/g) ?? []).length;
    if (gbInvalid < utf8Invalid) return repairCommonMojibake(gb18030);
  } catch {
    // Keep the UTF-8 result on browsers without GB18030 decoding support.
  }

  return repairCommonMojibake(utf8);
}

function isLikelyBrokenPdfText(text: string) {
  const suspicious = text.match(/[?\ufffd\u0000-\u0008\u000b\u000c\u000e-\u001f\ue000-\uf8ff]/g)?.length ?? 0;
  return suspicious >= 3 && suspicious / Math.max(text.length, 1) > 0.04;
}

function createTurndownService() {
  const turndown = new TurndownService({ headingStyle: "atx", bulletListMarker: "-", codeBlockStyle: "fenced" });
  turndown.use(gfm);
  turndown.addRule("lineBreak", { filter: "br", replacement: () => "\n" });
  return turndown;
}

function textToMarkdown(text: string) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  return cleanMarkdown(
    lines
      .map((line) => {
        const value = line.trim();
        if (!value) return "";
        if (/^#{1,6}\s/.test(value) || /^[-*+]\s/.test(value) || /^\d+[.)]\s/.test(value)) return value;
        if (value.length <= 42 && !/[。！？；，,.!?;:]$/.test(value)) return `## ${value}`;
        return value;
      })
      .join("\n\n"),
  );
}

async function convertPdf(file: File) {
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await getDocument({ data }).promise;
  const pages: string[] = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const entries = (content.items as Array<{ str?: string; transform?: number[] }>)
      .filter((item) => item.str?.trim())
      .map((item) => ({ text: repairCommonMojibake(item.str!.trim()), y: item.transform?.[5] ?? 0 }));

    if (!entries.length) continue;
    const lines: string[] = [];
    let currentLine = "";
    let previousY = entries[0].y;

    for (const entry of entries) {
      if (Math.abs(entry.y - previousY) > 3.4 && currentLine) {
        lines.push(currentLine);
        currentLine = entry.text;
      } else {
        currentLine += `${currentLine ? " " : ""}${entry.text}`;
      }
      previousY = entry.y;
    }
    if (currentLine) lines.push(currentLine);

    const pageText = lines.join("\n");
    if (isLikelyBrokenPdfText(pageText)) throw new Error("PDF text encoding is invalid; OCR is recommended.");
    const body = textToMarkdown(pageText);
    if (body) pages.push(`<!-- page ${pageNumber} -->\n\n${body}`);
  }

  if (!pages.length) {
    throw new Error("未提取到文字。该 PDF 可能是扫描件，请先进行 OCR 识别。");
  }

  return { markdown: `# ${nameWithoutExtension(file.name)}\n\n${pages.join("\n\n---\n\n")}`, pages: pdf.numPages };
}

function describeOcrProgress(status: string, progress: number) {
  const percent = Number.isFinite(progress) ? ` ${Math.round(progress * 100)}%` : "";
  if (status.includes("loading language")) return `\u6b63\u5728\u4e0b\u8f7d\u4e2d\u6587 OCR \u6a21\u578b${percent}\uff08\u9996\u6b21\u4f7f\u7528\u53ef\u80fd\u9700\u8981\u4e00\u70b9\u65f6\u95f4\uff09`;
  if (status.includes("loading tesseract core")) return `\u6b63\u5728\u52a0\u8f7d OCR \u5f15\u64ce${percent}`;
  if (status.includes("initializing")) return "\u6b63\u5728\u521d\u59cb\u5316 OCR \u5f15\u64ce\u2026";
  if (status.includes("recognizing text")) return `\u6b63\u5728\u8bc6\u522b\u9875\u9762\u6587\u5b57${percent}`;
  return `\u6b63\u5728\u51c6\u5907 OCR \u8bc6\u522b${percent}`;
}

async function convertPdfWithOcr(file: File, onProgress: (message: string) => void) {
  onProgress("\u6b63\u5728\u8bfb\u53d6 PDF \u9875\u9762\u2026");
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await getDocument({ data }).promise;
  onProgress("\u6b63\u5728\u542f\u52a8 OCR \u5f15\u64ce\u2026");
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("chi_sim+eng", 1, {
    logger: ({ status, progress }) => onProgress(describeOcrProgress(status, progress)),
  });
  await worker.setParameters({ user_defined_dpi: "300", preserve_interword_spaces: "1" });
  const pages: string[] = [];

  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      onProgress(`\u6b63\u5728\u6e32\u67d3\u7b2c ${pageNumber}/${pdf.numPages} \u9875\uff0c\u51c6\u5907\u8bc6\u522b\u2026`);
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 2.5 });
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("\u65e0\u6cd5\u521b\u5efa OCR \u56fe\u50cf\u753b\u5e03\u3002");

      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, canvasContext: context, viewport }).promise;
      onProgress(`\u6b63\u5728\u8bc6\u522b\u7b2c ${pageNumber}/${pdf.numPages} \u9875\u2026`);
      const result = await worker.recognize(canvas);
      const text = result.data.text.replace(/\uFFFD/g, "").trim();
      if (text && !isLikelyBrokenPdfText(text)) pages.push(`<!-- OCR \u7b2c ${pageNumber} \u9875 -->\n\n${textToMarkdown(text)}`);
    }
  } finally {
    await worker.terminate();
  }

  if (!pages.length) throw new Error("OCR \u672a\u8bc6\u522b\u5230\u53ef\u7528\u6587\u5b57\uff0c\u8bf7\u786e\u8ba4\u9875\u9762\u6e05\u6670\u4e14\u65b9\u5411\u6b63\u786e\u3002");
  return { markdown: `# ${nameWithoutExtension(file.name)}\n\n${pages.join("\n\n---\n\n")}`, pages: pdf.numPages };
}
async function convertDocx(file: File) {
  const result = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
  const turndown = createTurndownService();
  const markdown = cleanMarkdown(turndown.turndown(result.value));
  if (!markdown) throw new Error("此 DOCX 中没有可转换的文字内容。");
  return { markdown: `# ${nameWithoutExtension(file.name)}\n\n${markdown}`, pages: "—" };
}

async function convertHtml(file: File) {
  const html = await readTextFile(file);
  const markdown = cleanMarkdown(createTurndownService().turndown(html));
  if (!markdown) throw new Error("\u6b64 HTML \u6587\u4ef6\u4e2d\u6ca1\u6709\u53ef\u8f6c\u6362\u7684\u6b63\u6587\u5185\u5bb9\u3002");
  return { markdown: `# ${nameWithoutExtension(file.name)}\n\n${markdown}`, pages: "\u2014" };
}

async function convertFile(file: File) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (!extension || !ACCEPTED_EXTENSIONS.includes(extension)) {
    throw new Error("暂仅支持 PDF、DOCX、TXT 和 MD 文件。");
  }
  if (extension === "pdf") return convertPdf(file);
  if (extension === "docx") return convertDocx(file);
  if (extension === "html" || extension === "htm") return convertHtml(file);
  const text = await readTextFile(file);
  return { markdown: extension === "md" ? cleanMarkdown(text) : `# ${nameWithoutExtension(file.name)}\n\n${textToMarkdown(text)}`, pages: "—" };
}

export default function App() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [markdown, setMarkdown] = useState(starterMarkdown);
  const [meta, setMeta] = useState<DocumentMeta | null>(null);
  const [status, setStatus] = useState<ConvertStatus>("idle");
  const [error, setError] = useState("");
  const [ocrCandidate, setOcrCandidate] = useState<File | null>(null);
  const [ocrProgress, setOcrProgress] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(true);

  const words = useMemo(() => markdown.replace(/[#>*_`\-\n]/g, " ").split(/\s+/).filter(Boolean).length, [markdown]);
  const characterCount = markdown.length;
  const isWelcomeDocument = meta === null;

  const saveConvertedDocument = useCallback((file: File, result: { markdown: string; pages: string | number }) => {
    setMarkdown(result.markdown);
    setMeta({
      name: file.name,
      size: readableBytes(file.size),
      pages: String(result.pages),
      type: file.name.split(".").pop()?.toUpperCase() ?? "FILE",
    });
    setStatus("done");
  }, []);

  const handleFile = useCallback(async (file?: File) => {
    if (!file) return;
    setStatus("converting");
    setError("");
    setOcrCandidate(null);
    setOcrProgress("");
    try {
      saveConvertedDocument(file, await convertFile(file));
    } catch (err) {
      const message = err instanceof Error ? err.message : "\u8f6c\u6362\u5931\u8d25\uff0c\u8bf7\u91cd\u8bd5\u3002";
      setStatus("error");
      setError(message);
      if (file.name.toLowerCase().endsWith(".pdf")) setOcrCandidate(file);
    }
  }, [saveConvertedDocument]);

  const handleOcr = useCallback(async () => {
    if (!ocrCandidate) return;
    setStatus("converting");
    setError("");
    try {
      const result = await convertPdfWithOcr(ocrCandidate, setOcrProgress);
      saveConvertedDocument(ocrCandidate, result);
      setOcrCandidate(null);
      setOcrProgress("");
    } catch (err) {
      setStatus("error");
      setError(`OCR \u8bc6\u522b\u5931\u8d25\uff1a${err instanceof Error ? err.message : "\u8bf7\u68c0\u67e5\u7f51\u7edc\u548c\u6587\u4ef6\u540e\u91cd\u8bd5\u3002"}`);
    }
  }, [ocrCandidate, saveConvertedDocument]);

  const downloadMarkdown = () => {
    const outputName = `${nameWithoutExtension(meta?.name ?? "markdown-document")}.md`;
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = outputName;
    link.click();
    URL.revokeObjectURL(url);
  };

  const copyMarkdown = async () => {
    await navigator.clipboard.writeText(markdown);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const reset = () => {
    setMarkdown(starterMarkdown);
    setMeta(null);
    setStatus("idle");
    setError("");
    setOcrCandidate(null);
    setOcrProgress("");
    if (fileInput.current) fileInput.current.value = "";
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="墨记首页">
          <span className="brand-mark"><FileText size={19} strokeWidth={2.4} /></span>
          <span>墨记</span>
        </a>
        <nav className="top-actions" aria-label="文档操作">
          <span className="privacy-note"><span className="dot" /> 本地转换，不上传文件</span>
          <button className="ghost-button" onClick={reset}><RotateCcw size={16} /> 重新开始</button>
          <button className="primary-button" onClick={downloadMarkdown} disabled={!markdown}><Download size={16} /> 导出 .md</button>
        </nav>
      </header>

      <section className="workspace" id="top">
        <aside className="left-panel">
          <div className="section-label">原始文档</div>
          {!meta ? (
            <div
              className={`drop-zone ${isDragging ? "is-dragging" : ""}`}
              onDragOver={(event) => { event.preventDefault(); setIsDragging(true); }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(event) => { event.preventDefault(); setIsDragging(false); void handleFile(event.dataTransfer.files[0]); }}
            >
              <div className="upload-icon"><UploadCloud size={27} /></div>
              <h1>转换你的文档</h1>
              <p>拖入文件到这里，或从设备中选择</p>
              <button className="select-button" onClick={() => fileInput.current?.click()}><FolderOpen size={17} /> 选择文件</button>
              <input ref={fileInput} type="file" accept=".pdf,.docx,.txt,.md,.html,.htm" hidden onChange={(event) => void handleFile(event.target.files?.[0])} />
              <div className="supported-types"><span>PDF</span><span>DOCX</span><span>HTML</span><span>TXT</span><span>MD</span></div>
            </div>
          ) : (
            <div className="file-card">
              <div className="file-row"><span className="file-icon"><FileText size={19} /></span><button className="remove-file" onClick={reset} aria-label="移除文件"><X size={16} /></button></div>
              <strong title={meta.name}>{meta.name}</strong>
              <div className="file-meta"><span>{meta.type}</span><span>{meta.size}</span><span>{meta.pages} 页</span></div>
              {status === "converting" ? <div className="progress-row"><LoaderCircle className="spin" size={15} /> 正在提取文档内容…</div> : <div className="ready-row"><Check size={15} /> 已转换为 Markdown</div>}
              <button className="replace-button" onClick={() => fileInput.current?.click()}><FolderOpen size={15} /> 更换文件</button>
              <input ref={fileInput} type="file" accept=".pdf,.docx,.txt,.md,.html,.htm" hidden onChange={(event) => void handleFile(event.target.files?.[0])} />
            </div>
          )}

          {status === "converting" && ocrCandidate && (
            <div className="ocr-progress-card" role="status" aria-live="polite">
              <LoaderCircle className="spin" size={18} />
              <div>
                <strong>{"OCR \u8bc6\u522b\u8fdb\u884c\u4e2d"}</strong>
                <p>{ocrProgress || "\u6b63\u5728\u51c6\u5907\u8bc6\u522b\uff0c\u8bf7\u4fdd\u6301\u9875\u9762\u6253\u5f00\u2026"}</p>
                <small>{"\u9996\u6b21\u4f7f\u7528\u4f1a\u4e0b\u8f7d\u4e2d\u6587\u8bc6\u522b\u6a21\u578b\uff1b\u4e0b\u8f7d\u5b8c\u6210\u540e\u5c06\u81ea\u52a8\u7ee7\u7eed\u3002"}</small>
              </div>
            </div>
          )}

          {error && (
            <div className="error-card">
              <div className="error-message"><Info size={17} /><span>{error}</span></div>
              {ocrCandidate && (
                <button className="ocr-button" onClick={() => void handleOcr()} disabled={status === "converting"}>
                  {status === "converting" ? <LoaderCircle className="spin" size={15} /> : <ScanText size={16} />}
                  {status === "converting" ? (ocrProgress || "\u6b63\u5728\u8bc6\u522b\u626b\u63cf\u4ef6\u2026") : "OCR \u8bc6\u522b\u626b\u63cf\u7248 PDF"}
                </button>
              )}
            </div>
          )}

          <div className="tip-card">
            <div className="tip-title"><Sparkles size={16} /> 使用提示</div>
            <p>{"\u626b\u63cf\u7248 PDF \u8f6c\u6362\u5931\u8d25\u540e\uff0c\u53ef\u70b9\u51fb OCR \u8bc6\u522b\u3002\u9996\u6b21\u4f7f\u7528\u4f1a\u4e0b\u8f7d\u4e2d\u6587\u8bc6\u522b\u6a21\u578b\uff0c\u6587\u4ef6\u672c\u8eab\u4e0d\u4f1a\u4e0a\u4f20\u3002"}</p>
          </div>
        </aside>

        <section className="editor-panel">
          <div className="editor-toolbar">
            <div><span className="section-label">Markdown</span><span className="filename">{meta ? `${nameWithoutExtension(meta.name)}.md` : "untitled.md"}</span></div>
            <div className="editor-actions">
              <button className="icon-button" onClick={() => setShowPreview((value) => !value)} title="切换预览"><PanelLeftClose size={17} /></button>
              <button className="copy-button" onClick={() => void copyMarkdown()}>{copied ? <Check size={15} /> : <Clipboard size={15} />}{copied ? "已复制" : "复制"}</button>
            </div>
          </div>
          <textarea className="markdown-editor" aria-label="Markdown 编辑器" value={markdown} onChange={(event) => setMarkdown(event.target.value)} spellCheck={false} />
          <div className="editor-status"><span>{isWelcomeDocument ? "示例内容" : status === "converting" ? "转换中" : "已自动保存"}</span><span>{words} 词 · {characterCount.toLocaleString()} 字符</span></div>
        </section>

        {showPreview && (
          <section className="preview-panel">
            <div className="preview-toolbar"><span className="section-label">预览</span><button className="preview-mode">渲染视图 <ChevronDown size={15} /></button></div>
            <article className="markdown-preview"><ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown></article>
          </section>
        )}
      </section>

      <footer className="footer-note">支持常见文字版 PDF、DOCX、HTML、TXT 与 Markdown 文件 · 文件仅在当前浏览器内处理</footer>
    </main>
  );
}
