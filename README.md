[README.md](https://github.com/user-attachments/files/30381843/README.md)
# 文档转 Markdown

一个在浏览器内将常见文档转换为 Markdown 的本地工具。文件仅在当前浏览器处理，不会上传到服务器。

## 功能

- 支持 **PDF、DOCX、HTML、TXT 和 Markdown** 文件。
- 从文字版 PDF 中提取内容，并按页面生成 Markdown。
- 扫描版 PDF 可使用本地 OCR（中文 + 英文）识别。
- 提供 Markdown 编辑、预览、复制与 `.md` 导出功能。
- TXT、HTML 和 Markdown 文件支持 UTF-8 与 GB18030 编码兼容处理。

## 快速开始

### 方式一：双击启动（Windows）

双击项目根目录中的：

```text
启动应用.cmd
```

### 方式二：命令行启动

```bash
npm install
npm run dev
```

然后在浏览器打开 `http://127.0.0.1:5173/`。

## 使用方式

1. 拖入或选择需要转换的文件。
2. 对于可提取文字的文档，系统会自动生成 Markdown。
3. 如果 PDF 是扫描件或文字编码异常，点击 **OCR 识别扫描版 PDF**。
4. 在编辑器中调整 Markdown，然后复制或导出 `.md` 文件。

## OCR 说明

- OCR 使用 `tesseract.js` 和 `chi_sim+eng` 语言模型。
- 首次运行时需要下载中文识别模型，请保持页面打开并确保网络可用。
- 清晰、正向的扫描页面可获得更好的识别效果。
- 如果原始 PDF 画面中字符本身已显示为问号或模糊图形，OCR 无法恢复丢失的原始字形。

## 支持格式

| 格式 | 处理方式 |
| --- | --- |
| PDF | 提取内嵌文字；扫描件可启用 OCR |
| DOCX | 保留标题、列表、链接等常见结构 |
| HTML/HTM | 转换为 Markdown |
| TXT | 保留段落并进行基础结构化 |
| MD | 直接加载并编辑 |

## 技术栈

- React + TypeScript + Vite
- PDF.js (`pdfjs-dist`)
- Tesseract.js
- Mammoth
- Turndown
- React Markdown + remark-gfm

## 常用命令

```bash
# 开发模式
npm run dev

# 生成生产构建
npm run build

# 预览生产构建
npm run preview
```

## 注意

转换结果受原始文件结构、PDF 字体信息和扫描清晰度影响。复杂表格、多栏排版与低清晰度扫描件可能需要在导出后进一步手动整理。
