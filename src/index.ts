#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { ArXivClient } from '@agentic/arxiv';
import axios from "axios";
import * as fs from "fs";
import * as path from "path";
import { promisify } from "util";
import { exec } from "child_process";
import { PdfReader } from "pdfreader";
const execAsync = promisify(exec);

// 工作目录设置 - 必须设置环境变量
const WORK_DIR_ENV = process.env.WORK_DIR;

if (!WORK_DIR_ENV) {
  console.error("❌ 错误: 必须设置 WORK_DIR 环境变量");
  console.error("请设置工作目录，例如:");
  console.error("  export WORK_DIR=/path/to/your/work/directory");
  console.error("  或者在运行时指定: WORK_DIR=/path/to/dir node server.js");
  process.exit(1);
}

const WORK_DIR: string = WORK_DIR_ENV;

try {
  if (!fs.existsSync(WORK_DIR)) {
    fs.mkdirSync(WORK_DIR, { recursive: true });
    console.log(`✅ 工作目录已创建: ${WORK_DIR}`);
  } else {
    console.log(`✅ 使用工作目录: ${WORK_DIR}`);
  }
} catch (error) {
  console.error(`❌ 无法创建或访问工作目录 ${WORK_DIR}:`, error);
  console.error("请检查路径是否正确且有写入权限");
  process.exit(1);
}

// OpenRouter API 配置
const OPENROUTER_API_URL = "https://openrouter.ai/api/v1/chat/completions";
const OPENROUTER_API_KEY_ENV = process.env.OPENROUTER_API_KEY;

if (!OPENROUTER_API_KEY_ENV) {
  console.error("❌ 错误: 必须设置 OPENROUTER_API_KEY 环境变量");
  console.error("您可以通过以下链接获取 API key: https://openrouter.ai/keys");
  process.exit(1);
}

const OPENROUTER_API_KEY: string = OPENROUTER_API_KEY_ENV;
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || "tencent/hy3-preview:free";

// 初始化 ArXiv 客户端
const arxivClient = new ArXivClient({});

// 创建 MCP 服务器
const server = new Server(
  {
    name: "mdpi-server-mcp-server",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

function buildRefQuery(
  section: string,
  additionalInstructions?: string,
  textContent?: string
): string {
  const baseQuery = "lower limb joint moment estimation deep learning";
  const sectionKeywords: Record<string, string> = {
    abstract: "summary abstract",
    introduction: "introduction background",
    related_work: "related work literature review",
    method: "method model architecture",
    experiments: "experiment dataset evaluation",
    results: "results analysis",
    discussion: "discussion implications",
    conclusion: "conclusion future work"
  };
  let query = baseQuery;
  if (sectionKeywords[section]) query += " " + sectionKeywords[section];
  if (additionalInstructions) query += " " + additionalInstructions;
  if (textContent) {
    // 取前 200 个字符作为补充
    const snippet = textContent.slice(0, 200).replace(/[^a-zA-Z0-9\s]/g, " ");
    query += " " + snippet;
  }
  return query.slice(0, 300); // 限制长度
}

async function buildRefContext(query: string, maxResults: number): Promise<{
  refPrompt: string;
  bibContent: string;
}> {
  const results = await searchArxivPapers(query, maxResults);
  const bibEntries: string[] = [];
  const summaries: string[] = [];

  for (const paper of results.papers) {
    bibEntries.push(`@article{${paper.id},
  title = {${paper.title}},
  author = {${paper.authors.map((a: any) => a.name).join(' and ')}},
  journal = {arXiv preprint},
  year = {${paper.published.slice(0,4)}},
  eprint = {${paper.id}},
  archivePrefix = {arXiv},
  primaryClass = {cs.LG},
  url = {${paper.url}}
}`);
    summaries.push(`- \\cite{${paper.id}} ${paper.title}. ${paper.summary.substring(0, 200)}...`);
  }

  const refPrompt = `
**Relevant literature for citation (use \\cite{id} in the text):**
${summaries.join('\n')}
`;
  const bibContent = bibEntries.join('\n\n');
  return { refPrompt, bibContent };
}

// 支持的文献文件扩展名
const REFERENCE_EXTS = ['.txt', '.md', '.tex', '.bib', '.pdf'];

async function readReferenceContents(dirPath: string): Promise<string> {
  if (!fs.existsSync(dirPath)) {
    throw new Error(`目录不存在: ${dirPath}`);
  }
  const files = fs.readdirSync(dirPath);
  let combinedText = "";
  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (!REFERENCE_EXTS.includes(ext)) continue;
    const filePath = path.join(dirPath, file);
    const content = fs.readFileSync(filePath, "utf-8");
    // 截取前 5000 字符以免 token 过多
    combinedText += `\n\n--- 文件: ${file} ---\n${content.slice(0, 5000)}`;
  }
  if (!combinedText) {
    throw new Error("目录下没有可读取的文献文件（支持 .txt, .md, .tex, .bib, .pdf（文本内容））");
  }
  return combinedText;
}

async function analyzeWritingStyle(referenceText: string): Promise<string> {
  const systemPrompt = "You are an expert in academic writing analysis.";
  const userPrompt = `Analyze the following academic writing samples and summarize the key characteristics of the writing style. Include aspects such as:
- Sentence structure (e.g., long and complex vs. short and direct)
- Use of technical terminology and jargon
- Tone (e.g., formal, objective, cautious)
- Paragraph organization and flow
- Typical expressions or phrase patterns

Provide a concise paragraph describing the style, which can be used as guidance for generating new text in the same style.

Samples:
${referenceText}`;

  return await callOpenRouterAPI(userPrompt, systemPrompt);
}

// 工具函数：搜索 arXiv 论文
async function searchArxivPapers(query: string, maxResults: number = 5): Promise<{ totalResults: number, papers: any[] }> {
  try {
    const results = await arxivClient.search({
      start: 0,
      searchQuery: {
        include: [
          { field: "all", value: query }
        ]
      },
      maxResults: maxResults
    });

    const papers = results.entries.map(entry => {
      const urlParts = entry.url.split('/');
      const arxivId = urlParts[urlParts.length - 1];

      return {
        id: arxivId,
        url: entry.url,
        title: entry.title.replace(/\s+/g, ' ').trim(),
        summary: entry.summary.replace(/\s+/g, ' ').trim(),
        published: entry.published,
        authors: entry.authors || []
      };
    });

    return {
      totalResults: results.totalResults,
      papers: papers
    };
  } catch (error) {
    console.error("搜索 arXiv 论文时出错:", error);
    throw new Error(`搜索失败: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// 工具函数：下载 arXiv PDF
async function downloadArxivPdf(input: string): Promise<string> {
  try {
    let arxivId: string;
    let pdfUrl: string;

    if (input.startsWith('http://') || input.startsWith('https://')) {
      const urlParts = input.split('/');
      arxivId = urlParts[urlParts.length - 1];
      pdfUrl = input.replace('/abs/', '/pdf/') + '.pdf';
    } else {
      arxivId = input;
      pdfUrl = `http://arxiv.org/pdf/${arxivId}.pdf`;
    }

    const cleanArxivId = arxivId.replace(/v\d+$/, '');
    const pdfPath = path.join(WORK_DIR, `${cleanArxivId}.pdf`);

    if (fs.existsSync(pdfPath)) {
      console.log(`PDF 文件已存在: ${pdfPath}`);
      return pdfPath;
    }

    console.log(`正在下载 PDF: ${pdfUrl}`);

    const response = await axios({
      method: 'GET',
      url: pdfUrl,
      responseType: 'stream',
      timeout: 30000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Mdpi-Writer-MCP-Server/1.0)'
      }
    });

    const writer = fs.createWriteStream(pdfPath);
    response.data.pipe(writer);

    return new Promise<string>((resolve, reject) => {
      writer.on('finish', () => {
        console.log(`PDF 下载完成: ${pdfPath}`);
        resolve(pdfPath);
      });
      writer.on('error', (error) => {
        console.error(`PDF 下载失败: ${error}`);
        if (fs.existsSync(pdfPath)) {
          fs.unlinkSync(pdfPath);
        }
        reject(error);
      });
    });
  } catch (error) {
    console.error("下载 PDF 时出错:", error);
    throw new Error(`下载失败: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// 工具函数：使用 OpenRouter AI 模型
async function callOpenRouterAPI(prompt: string, systemPrompt?: string): Promise<string> {
  try {
    const messages: Array<{ role: string, content: string }> = [];
    if (systemPrompt) {
      messages.push({ role: "system", content: systemPrompt });
    }
    messages.push({ role: "user", content: prompt });

    const response = await axios.post(OPENROUTER_API_URL, {
      model: OPENROUTER_MODEL,
      messages: messages,
      stream: false,
      max_tokens: 8192,
      temperature: 0.7,
      top_p: 0.7,
    }, {
      headers: {
        "Authorization": `Bearer ${OPENROUTER_API_KEY}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "http://localhost",  // 根据 OpenRouter 要求添加
        "X-Title": "Mdpi Writer MCP Server"
      }
    });

    return response.data.choices[0].message.content;
  } catch (error) {
    console.error("调用 OpenRouter API 时出错:", error);
    throw new Error(`AI 调用失败: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function analyzeCodeForMethod(code: string, modelName?: string): Promise<string> {
  const systemPrompt = `You are an expert in deep learning and biomechanics. Write a detailed "Method" section for an academic paper in LaTeX format (MDPI template style). Describe the model architecture based on the provided code. Use professional, precise language. Include subsections like "Network Architecture", "Attention Mechanisms", "Training Details". Use mathematical notation where appropriate.`;

  const userPrompt = `Here is the implementation code for a joint moment estimation model${modelName ? ` named ${modelName}` : ""}. Please generate the Method section in LaTeX, describing the network structure, components (e.g., TCN, GRU, attention), input/output dimensions, and any special modules.

\`\`\`
${code.slice(0, 10000)}
\`\`\`

Output only the LaTeX content for the method section (no preamble, no \\begin{document}).`;

  return await callOpenRouterAPI(userPrompt, systemPrompt);
}

async function generateSection(
  section: string,
  additionalInstructions?: string,
  previousContent?: string,
  referenceDir?: string
): Promise<string> {
  // 风格分析结果
  let styleGuidance = "";
  if (referenceDir) {
    const refText = await readReferenceContents(referenceDir);
    const styleAnalysis = await analyzeWritingStyle(refText);
    styleGuidance = `\n\nIMPORTANT: Mimic the following writing style in the generated section:\n${styleAnalysis}\n`;
  }

  const sectionMap: Record<string, string> = {
    abstract: "Abstract",
    introduction: "Introduction",
    related_work: "Related Work",
    method: "Proposed Method",
    experiments: "Experiments",
    results: "Results",
    discussion: "Discussion",
    conclusion: "Conclusion"
  };
  const fullName = sectionMap[section] || section;

  const systemPrompt = `You are an academic writer specializing in lower-limb joint moment estimation using deep learning. Write a ${fullName} section in LaTeX format suitable for MDPI template. Use professional, coherent English. Include appropriate citations (use \\cite{...} placeholders).`;

  let userPrompt = `Generate the ${fullName} section for a paper on deep learning-based joint moment estimation.`;
  if (previousContent) {
    userPrompt += `\n\nPrevious content for context:\n${previousContent.slice(0, 1000)}`;
  }
  if (additionalInstructions) {
    userPrompt += `\n\nAdditional instructions: ${additionalInstructions}`;
  }
  userPrompt += styleGuidance;
  userPrompt += `\n\nOutput only the LaTeX content for this section.`;

  return await callOpenRouterAPI(userPrompt, systemPrompt);
}

async function reviseSection(content: string, instruction: string): Promise<string> {
  const systemPrompt = `You are a meticulous academic editor. Revise the provided LaTeX text according to the user's instruction. Maintain the LaTeX formatting and citation commands. Output only the revised text.`;
  const userPrompt = `Original text:\n${content}\n\nRevision instruction: ${instruction}`;
  return await callOpenRouterAPI(userPrompt, systemPrompt);
}

async function searchAndFormatReferences(query: string, maxResults: number): Promise<string> {
  const results = await searchArxivPapers(query, maxResults);
  const bibEntries: string[] = [];
  for (const paper of results.papers) {
    const entry = `@article{${paper.id},
  title = {${paper.title}},
  author = {${paper.authors.map((a: any) => a.name).join(' and ')}},
  journal = {arXiv preprint},
  year = {${paper.published.slice(0, 4)}},
  eprint = {${paper.id}},
  archivePrefix = {arXiv},
  primaryClass = {cs.LG},
  url = {${paper.url}}
}`;
    bibEntries.push(entry);
  }
  return bibEntries.join('\n\n');
}

async function assembleLatexDocument(parts: any): Promise<string> {
  const {
    title, authors, abstract, introduction, relatedWork, method,
    experiments, results, conclusion, bibtex
  } = parts;

  let doc = `\\documentclass[journal={sensors}, manuscript=article]{mdpi}\n`;
  doc += `\\title{${title}}\n`;
  doc += `\\author{${authors.join(', ')}}\n`;
  doc += `\\begin{document}\n\\maketitle\n`;
  doc += `\\begin{abstract}\n${abstract}\n\\end{abstract}\n`;
  doc += `\\section{Introduction}\n${introduction}\n`;
  if (relatedWork) doc += `\\section{Related Work}\n${relatedWork}\n`;
  doc += `\\section{Proposed Method}\n${method}\n`;
  doc += `\\section{Experiments}\n${experiments}\n`;
  if (results) doc += `\\section{Results}\n${results}\n`;
  doc += `\\section{Conclusion}\n${conclusion}\n`;

  if (bibtex) {
    doc += `\\begin{filecontents}{references.bib}\n${bibtex}\n\\end{filecontents}\n`;
    doc += `\\bibliographystyle{mdpi}\n\\bibliography{references}\n`;
  }
  doc += `\\end{document}`;
  return doc;
}

// 注册工具列表处理器
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "search_arxiv",
        description: "搜索 arXiv 论文",
        inputSchema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "搜索英文关键词"
            },
            maxResults: {
              type: "number",
              description: "最大结果数量",
              default: 5
            }
          },
          required: ["query"]
        }
      },
      {
        name: "download_arxiv_pdf",
        description: "下载 arXiv PDF 文件",
        inputSchema: {
          type: "object",
          properties: {
            input: {
              type: "string",
              description: "arXiv 论文URL（如：http://arxiv.org/abs/2403.15137v1）或 arXiv ID（如：2403.15137v1），优先使用URL"
            }
          },
          required: ["input"]
        }
      },
      // 新增：清空工作区工具
      {
        name: "clear_workdir",
        description: "清空工作区所有文件（危险操作）",
        inputSchema: {
          type: "object",
          properties: {},
          required: []
        }
      },
      {
        name: "analyze_code_for_method",
        description: "解析上传的模型代码，生成学术论文中「方法」部分的描述（LaTeX 格式），聚焦网络架构、模块功能与数据流。",
        inputSchema: {
          type: "object",
          properties: {
            codePath: { type: "string", description: "代码文件路径（与 codeContent 二选一）" },
            codeContent: { type: "string", description: "代码文本内容" },
            modelName: { type: "string", description: "模型名称（可选，用于标题）" }
          },
          required: []
        }
      },
      {
        name: "revise_section",
        description: "对已有章节内容进行学术化润色、扩写或调整，保持 MDPI LaTeX 格式。",
        inputSchema: {
          type: "object",
          properties: {
            content: { type: "string", description: "需要修改的原始文本（LaTeX 片段）" },
            instruction: { type: "string", description: "修改要求，如 '扩写至 500 字'、'加强逻辑衔接'、'转为被动语态'" }, 
            autoRefs: {
              "type": "boolean",
              "description": "是否自动搜索并引用相关 arXiv 论文（默认 false）",
              "default": false
            },
            refQuery: {
              "type": "string",
              "description": "自定义文献搜索关键词（若不提供，则从章节主题中自动生成）"
            },
            refCount: {
              "type": "number",
              "description": "期望引用的参考文献数量（默认 5）",
              "default": 5
            }
          },
          required: ["content", "instruction"]
        }
      },
      {
        name: "search_and_format_references",
        description: "根据关键词搜索 arXiv 论文，返回格式化的 BibTeX 条目，可直接用于 LaTeX 文档。",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "搜索关键词（如 'sEMG joint moment prediction'）" },
            maxResults: { type: "number", description: "返回结果数量（默认 5）", default: 5 }
          },
          required: ["query"]
        }
      },
      {
        name: "assemble_latex_document",
        description: "将用户提供的各章节内容（Abstract, Introduction, Method, Experiments 等）组装成一个完整的 MDPI LaTeX 文档草稿。",
        inputSchema: {
          type: "object",
          properties: {
            title: { type: "string", description: "论文标题" },
            authors: { type: "array", items: { type: "string" }, description: "作者列表" },
            abstract: { type: "string" },
            introduction: { type: "string" },
            relatedWork: { type: "string" },
            method: { type: "string" },
            experiments: { type: "string" },
            results: { type: "string" },
            conclusion: { type: "string" },
            bibtex: { type: "string", description: "BibTeX 参考文献内容" }
          },
          required: ["title", "abstract", "introduction", "method", "experiments", "conclusion"]
        }
      },
      {
        name: "generate_paper_section",
        description: "根据用户指定的章节类型（如 introduction、related_work、experiments、conclusion）和自定义要点，生成 LaTeX 格式的章节草稿。可指定参考文献目录以模仿其写作风格。",
        inputSchema: {
          type: "object",
          properties: {
            section: {
              type: "string",
              enum: ["abstract", "introduction", "related_work", "method", "experiments", "results", "discussion", "conclusion"],
              description: "要生成的章节类型"
            },
            additionalInstructions: { type: "string", description: "额外要求（如强调创新点、包含对比方法等）" },
            previousContent: { type: "string", description: "已有的前文内容（用于上下文连贯）" },
            referenceDir: { type: "string", description: "包含参考文献文件的本地目录路径，用于模仿其写作风格（可选）" }, 
            autoRefs: {
              "type": "boolean",
              "description": "是否自动搜索并引用相关 arXiv 论文（默认 false）",
              "default": false
            },
            refQuery: {
              "type": "string",
              "description": "自定义文献搜索关键词（若不提供，则从章节主题中自动生成）"
            },
            refCount: {
              "type": "number",
              "description": "期望引用的参考文献数量（默认 5）",
              "default": 5
            }
          },
          required: ["section"]
        }
      }
    ]
  };
});

// 注册工具调用处理器
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case "analyze_code_for_method": {
        const { codePath, codeContent, modelName } = args as any;
        let code = "";
        if (codePath) {
          if (!fs.existsSync(codePath)) throw new Error(`文件不存在: ${codePath}`);
          code = fs.readFileSync(codePath, "utf-8");
        } else if (codeContent) {
          code = codeContent;
        } else {
          throw new Error("必须提供 codePath 或 codeContent");
        }
        const methodText = await analyzeCodeForMethod(code, modelName);
        const outPath = path.join(WORK_DIR, `method_${Date.now()}.tex`);
        fs.writeFileSync(outPath, methodText, "utf-8");
        return {
          content: [{ type: "text", text: methodText, file: path.basename(outPath) }]
        };
      }

      case "revise_section": {
        const { content, instruction, autoRefs, refQuery, refCount = 5 } = args as any;
      
        let refContext = "";
        let bibPaths: string[] = [];
      
        // 自动搜索文献
        if (autoRefs) {
          const query = refQuery || buildRefQuery("", instruction, content);
          try {
            const { refPrompt, bibContent } = await buildRefContext(query, refCount);
            if (refPrompt.trim()) {
              refContext = refPrompt;
              const bibFileName = `refs_${Date.now()}.bib`;
              fs.writeFileSync(path.join(WORK_DIR, bibFileName), bibContent, "utf-8");
              bibPaths.push(bibFileName);
            }
          } catch (err) {
            console.warn("自动参考文献搜索失败:", err);
          }
        }
      
        // 构建提示
        const systemPrompt = `You are a meticulous academic editor. Revise the provided LaTeX text according to the user's instruction. Maintain the LaTeX formatting and existing citation commands. ${autoRefs ? 'If you add new statements, cite the provided references where appropriate using \\cite{id}.' : ''}`;
        let userPrompt = `Original text:\n${content}\n\nRevision instruction: ${instruction}`;
        if (refContext) {
          userPrompt += `\n\n${refContext}\n\nAdd or keep citations as appropriate.`;
        }
      
        const revised = await callOpenRouterAPI(userPrompt, systemPrompt);
        const outPath = path.join(WORK_DIR, `revised_${Date.now()}.tex`);
        fs.writeFileSync(outPath, revised, "utf-8");
      
        let resultText = revised;
        if (bibPaths.length > 0) {
          resultText += `\n\n📚 参考文献文件已保存: ${bibPaths.join(", ")}`;
        }
      
        return {
          content: [{
            type: "text",
            text: resultText,
            file: path.basename(outPath),
            ...(bibPaths.length > 0 && { bibFiles: bibPaths })
          }]
        };
      }

      case "search_and_format_references": {
        const { query, maxResults = 5 } = args as any;
        const bib = await searchAndFormatReferences(query, maxResults);
        const outPath = path.join(WORK_DIR, `refs_${Date.now()}.bib`);
        fs.writeFileSync(outPath, bib, "utf-8");
        return {
          content: [{ type: "text", text: bib, file: path.basename(outPath) }]
        };
      }

      case "assemble_latex_document": {
        const latex = await assembleLatexDocument(args);
        const outPath = path.join(WORK_DIR, `paper_draft_${Date.now()}.tex`);
        fs.writeFileSync(outPath, latex, "utf-8");
        return {
          content: [{ type: "text", text: "LaTeX 文档已组装完成。", file: path.basename(outPath) }]
        };
      }

      case "generate_paper_section": {
        const { section, additionalInstructions, previousContent, autoRefs, refQuery, refCount = 5 } = args as any;
      
        let refContext = "";
        let bibPaths: string[] = [];
      
        // 自动搜索文献
        if (autoRefs) {
          const query = refQuery || buildRefQuery(section, additionalInstructions, previousContent);
          try {
            const { refPrompt, bibContent } = await buildRefContext(query, refCount);
            if (refPrompt.trim()) {
              refContext = refPrompt;
              // 保存 BibTeX 文件
              const bibFileName = `refs_${Date.now()}.bib`;
              fs.writeFileSync(path.join(WORK_DIR, bibFileName), bibContent, "utf-8");
              bibPaths.push(bibFileName);
            }
          } catch (err) {
            console.warn("自动参考文献搜索失败:", err);
          }
        }
      
        // 构建系统提示
        const systemPrompt = `You are an academic writer specializing in lower-limb joint moment estimation using deep learning. Write a ${section} section in LaTeX format suitable for MDPI template. Use professional, coherent English. ${autoRefs ? 'You MUST cite the provided references at appropriate places using \\cite{id}.' : ''}`;
      
        let userPrompt = `Generate the ${section} section for a paper on deep learning-based joint moment estimation.`;
        if (previousContent) {
          userPrompt += `\n\nContext from previous sections:\n${previousContent.slice(0, 1000)}`;
        }
        if (additionalInstructions) {
          userPrompt += `\n\nAdditional instructions: ${additionalInstructions}`;
        }
        if (refContext) {
          userPrompt += `\n\n${refContext}\n\nPlease incorporate citations naturally in the generated text.`;
        }
        userPrompt += `\n\nOutput only the LaTeX content for this section.`;
      
        const sectionText = await callOpenRouterAPI(userPrompt, systemPrompt);
        const outPath = path.join(WORK_DIR, `${section}_${Date.now()}.tex`);
        fs.writeFileSync(outPath, sectionText, "utf-8");
      
        let resultText = sectionText;
        if (bibPaths.length > 0) {
          resultText += `\n\n📚 参考文献文件已保存: ${bibPaths.join(", ")}`;
        }
      
        return {
          content: [{
            type: "text",
            text: resultText,
            file: path.basename(outPath),
            ...(bibPaths.length > 0 && { bibFiles: bibPaths })
          }]
        };
      }

      case "search_arxiv": {
        const { query, maxResults = 5 } = args as { query: string; maxResults?: number };
        const results = await searchArxivPapers(query, maxResults);

        return {
          content: [{
            type: "text",
            text: `找到 ${results.papers.length} 篇相关论文（总计 ${results.totalResults} 篇）：\n\n${results.papers.map((paper, index) =>
              `${index + 1}. **${paper.title}**\n   ID: ${paper.id}\n   发布日期: ${paper.published}\n   作者: ${paper.authors.map((author: any) => author.name || author).join(', ')}\n   摘要: ${paper.summary.substring(0, 300)}...\n   URL: ${paper.url}\n`
            ).join('\n')}`
          }]
        };
      }

      case "download_arxiv_pdf": {
        const { input } = args as { input: string };
        const pdfPath = await downloadArxivPdf(input);

        return {
          content: [{
            type: "text",
            text: `PDF 下载成功: ${pdfPath}`,
            file: path.basename(pdfPath) // 新增文件名
          }]
        };
      }

      // 新增：清空工作区所有文件
      case "clear_workdir": {
        const files = fs.readdirSync(WORK_DIR).map(f => path.join(WORK_DIR, f));
        const removed: string[] = [];
        for (const file of files) {
          try {
            if (fs.lstatSync(file).isFile()) {
              fs.unlinkSync(file);
              removed.push(path.basename(file));
            }
          } catch (err) {
            // ignore
          }
        }
        return {
          content: [{
            type: "text",
            text: `工作区清理完成，删除文件: ${removed.join(', ')}`,
            files: removed
          }]
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error) {
    return {
      content: [{
        type: "text",
        text: `工具执行失败: ${error instanceof Error ? error.message : String(error)}`
      }],
      isError: true
    };
  }
});

// 启动服务器
console.log("启动 Mdpi Writer MCP Server...");
console.log(`✅ 工作目录已设置: ${WORK_DIR}`);
console.log(`✅ OpenRouter 模型: ${OPENROUTER_MODEL}`);

const transport = new StdioServerTransport();
await server.connect(transport);

console.log("🚀 Mdpi Writer MCP Server 已启动，等待连接...");
