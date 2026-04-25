# MDPI Writer MCP Server

一个基于 Model Context Protocol (MCP) 的学术论文智能写作助手。支持上传模型代码自动生成方法描述、按需生成论文各章节、学术化润色、自动引用 arXiv 文献、搜索并下载 arXiv 论文，并最终组装为符合 MDPI LaTeX 模板的论文草稿。

## 功能亮点

* 📄 **代码智能解析**：上传 PyTorch/TensorFlow 模型代码，自动生成学术化的“方法”部分（LaTeX 格式）
* 📝 **章节按需生成**：支持单独生成摘要、引言、相关工作、实验设计、结论等章节，可模仿参考文献写作风格并自动引用最新 arXiv 论文
* ✨ **学术润色修改**：对已有文本进行学术化改写、扩写或结构调整，支持自动插入相关文献引用
* 📚 **参考文献自动格式化**：根据关键词搜索 arXiv 论文，输出标准 BibTeX 条目
* 🔍 **arXiv 论文搜索**：直接搜索 arXiv 获取论文元数据（标题、作者、摘要、链接）
* 📥 **arXiv PDF 下载**：根据 arXiv ID 或 URL 下载论文 PDF 到工作目录
* 📑 **LaTeX 文档组装**：将各章节内容合并为完整的 MDPI 模板草稿
* 🗑️ **一键清理工作区**：清空所有生成的文件，避免空间积压
* 🤖 **OpenRouter 驱动**：依托 OpenRouter 接入多种大模型，内容生成高效、专业

> 每个工具调用都会返回实际保存的文件名，方便集成到自动化写作流程！

## 配置要求

### 环境变量

在使用前，请设置以下环境变量：

```bash
# 必需：OpenRouter API Key
export OPENROUTER_API_KEY="your_api_key_here"

# 可选：指定模型（默认使用 tencent/hy3-preview:free）
export OPENROUTER_MODEL="tencent/hy3-preview:free"

# 必需：工作目录（用于保存生成的 .tex、.bib 及下载的 PDF 文件）
export WORK_DIR="/path/to/your/data/directory"
```

### 获取 API Key

请通过以下链接获取 OpenRouter API Key：
[https://openrouter.ai/keys](https://openrouter.ai/keys)

## MCP 客户端配置

### Claude Desktop 配置

在 Claude Desktop 的配置文件中添加：

```json
{
  "mcpServers": {
    "mdpi-writer-mcp-server": {
      "command": "node",
      "args": [
        "\\my\\path\\to\\mdpi-writer-mcp-server\\src\\index.ts"
      ],
      "env": {
        "WORK_DIR": "/path/to/your/data/directory",
        "OPENROUTER_API_KEY": "your_api_key_here"
      }
    }
  }
}
```

配置文件位置：
- **macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows**: `%APPDATA%\Claude\claude_desktop_config.json`

### 其他 MCP 客户端

对于其他支持 MCP 的客户端，请参考其文档配置 stdio 传输方式。

## 可用工具与参数

### 1. 搜索 arXiv 论文
* **工具名**: `search_arxiv`
* **参数**:
  * `query`：搜索关键词（英文）
  * `maxResults`：最大结果数量（默认 5）

### 2. 下载 arXiv PDF
* **工具名**: `download_arxiv_pdf`
* **参数**:
  * `input`：arXiv 论文 URL 或 ID（如 `http://arxiv.org/abs/2403.15137v1` 或 `2403.15137v1`）

### 3. 解析代码生成方法部分
* **工具名**: `analyze_code_for_method`
* **参数**:
  * `codePath`：本地代码文件路径（与 `codeContent` 二选一）
  * `codeContent`：直接提供的代码文本
  * `modelName`：模型名称（可选）

### 4. 生成论文章节
* **工具名**: `generate_paper_section`
* **参数**:
  * `section`：章节类型，可选值：`abstract`, `introduction`, `related_work`, `method`, `experiments`, `results`, `discussion`, `conclusion`
  * `additionalInstructions`：额外要求（如“强调创新点”、“包含对比方法”）
  * `previousContent`：前文内容，用于保持上下文连贯（可选）
  * `referenceDir`：包含参考文献文件的本地目录路径，用于模仿其写作风格（可选）
  * `autoRefs`：是否自动搜索并引用相关 arXiv 论文（默认 `false`）
  * `refQuery`：自定义文献搜索关键词（若不提供，则从章节主题中自动生成）
  * `refCount`：期望引用的参考文献数量（默认 5）

### 5. 修改润色章节
* **工具名**: `revise_section`
* **参数**:
  * `content`：需要修改的原始文本（LaTeX 片段）
  * `instruction`：修改指令（如“扩写至 500 字”、“转为被动语态”）
  * `autoRefs`：是否自动搜索并引用相关 arXiv 论文（默认 `false`）
  * `refQuery`：自定义文献搜索关键词（若不提供，则从章节主题中自动生成）
  * `refCount`：期望引用的参考文献数量（默认 5）

### 6. 搜索并格式化参考文献
* **工具名**: `search_and_format_references`
* **参数**:
  * `query`：搜索关键词（如 `sEMG joint moment prediction`）
  * `maxResults`：返回数量（默认 5）

### 7. 组装完整 LaTeX 文档
* **工具名**: `assemble_latex_document`
* **参数**:
  * `title`：论文标题
  * `authors`：作者列表（数组）
  * `abstract`：摘要内容
  * `introduction`：引言内容
  * `relatedWork`：相关工作（可选）
  * `method`：方法内容
  * `experiments`：实验内容
  * `results`：结果内容（可选）
  * `conclusion`：结论内容
  * `bibtex`：BibTeX 格式的参考文献

### 8. 清理工作区文件
* **工具名**: `clear_workdir`
* **参数**: 无

## 文件输出规范

所有生成文件均保存至工作目录，文件名规则如下：

* `method_<timestamp>.tex` – 生成的方法部分 LaTeX 源码
* `<section>_<timestamp>.tex` – 指定章节的 LaTeX 源码
* `revised_<timestamp>.tex` – 润色后的章节内容
* `refs_<timestamp>.bib` – 格式化的 BibTeX 参考文献
* `paper_draft_<timestamp>.tex` – 完整论文草稿（可直接编译）
* `<arxiv_id>.pdf` – 下载的 arXiv 论文 PDF

## 使用流程示例

1. **文献调研**  
   使用 `search_arxiv` 检索相关论文，下载感兴趣的 PDF 到工作目录。

2. **分析模型代码**  
   使用 `analyze_code_for_method` 工具，传入模型代码，获得方法部分的 LaTeX 描述。

3. **生成各章节草稿**  
   依次调用 `generate_paper_section`，分别生成引言、实验设计、结论等。可开启 `autoRefs` 自动插入文献。

4. **润色与修改**  
   对不满意段落使用 `revise_section` 进行学术化改写，也可同步补充参考文献。

5. **获取参考文献**  
   调用 `search_and_format_references` 搜索相关 arXiv 论文，输出 `.bib` 文件备用。

6. **组装完整论文**  
   调用 `assemble_latex_document`，将各章节与参考文献合并为 MDPI 模板的 `.tex` 草稿。

7. **编译与提交**  
   使用本地 LaTeX 环境（如 TeX Live）编译草稿，生成 PDF 提交。

## 开发指南

### 本地开发

```bash
# 克隆项目
git clone https://github.com/yeffky/mdpi-writer-mcp-server.git
cd mdpi-writer-mcp-server

# 安装依赖
npm install

# 设置环境变量
export OPENROUTER_API_KEY="your_api_key"

# 开发模式运行
# Linux / macOS / Git Bash
WORK_DIR=/path/to/your/dir OPENROUTER_API_KEY=your-key npm run dev

# Windows PowerShell
$env:WORK_DIR="C:\path\to\dir"; $env:OPENROUTER_API_KEY="your-key"; npm run dev

# Windows CMD
set WORK_DIR=C:\path\to\dir && set OPENROUTER_API_KEY=your-key && npm run dev

# 构建
npm run build

# 运行构建版本
npm start
```

### 项目结构

```
mdpi-writer-mcp-server/
├── src/
│   └── index.ts          # 主服务器文件
├── package.json          # 项目配置
├── tsconfig.json         # TypeScript 配置
├── README.md             # 项目说明
└── DATA_DIR/             # 默认工作目录
    ├── *.tex             # LaTeX 章节文件
    ├── *.bib             # 参考文献文件
    ├── *.pdf             # 下载的论文 PDF
    └── paper_draft_*.tex # 完整论文草稿
```

### 自定义扩展

您可以根据需要扩展以下功能：

1. **更多模板支持**：增加 IEEE、Elsevier 等期刊的 LaTeX 模板
2. **图表自动生成**：基于实验结果自动生成表格和图表代码
3. **协作写作**：支持多用户通过 MCP 协同编辑同一文档
4. **语言风格定制**：允许用户定义偏好的学术写作风格
5. **版本控制**：自动保存每次修改的历史版本

## 技术栈

- **Node.js** >= 18.0.0
- **TypeScript** - 类型安全的 JavaScript
- **Model Context Protocol** - 标准化的 AI 上下文协议
- **OpenRouter API** - 统一的 AI 模型接入网关
- **axios** - HTTP 请求库
- **pdfreader** - PDF 文本提取
- **@agentic/arxiv** - arXiv API 封装

## 故障排除

### 常见问题

1. **API Key 错误**
   ```
   错误：请设置 OPENROUTER_API_KEY 环境变量
   解决：确保正确设置了 OpenRouter API Key
   ```

2. **代码文件读取失败**
   ```
   错误：文件不存在: /path/to/model.py
   解决：检查提供的代码路径是否正确，确保文件可读
   ```

3. **LaTeX 编译错误**
   - 生成的 `.tex` 文件可能需要手动微调（如特殊字符转义），建议在 Overleaf 或本地 TeX Live 中编译验证。

4. **工作目录权限问题**
   ```
   错误：EACCES: permission denied
   解决：确保工作目录有写入权限，或设置 WORK_DIR 到有权限的目录
   ```

## 贡献指南

欢迎贡献代码！请遵循以下步骤：

1. Fork 本项目
2. 创建特性分支：`git checkout -b feature/amazing-feature`
3. 提交更改：`git commit -m 'Add amazing feature'`
4. 推送分支：`git push origin feature/amazing-feature`
5. 创建 Pull Request

### 开发规范

- 使用 TypeScript 进行类型安全开发
- 遵循 ESLint 代码规范
- 添加适当的错误处理
- 编写清晰的注释和文档

## 许可证

本项目采用 MIT 许可证。详情请见 [LICENSE](LICENSE) 文件。

## 作者信息

- **作者**: yeffky
- **GitHub**: [https://github.com/yeffky](https://github.com/yeffky)
- **微信公众号**: yeffky

## 更新日志

### v1.0.0 (2026-04-23)
- 初始版本发布
- 包含论文写作全流程工具：代码解析、章节生成、润色、参考文献格式化、文档组装

## 相关链接

- [Model Context Protocol](https://modelcontextprotocol.io/)
- [MDPI LaTeX 模板](https://www.mdpi.com/authors/latex)
- [OpenRouter](https://openrouter.ai/)
- [Claude Desktop](https://claude.ai/download)

## 支持

如果您觉得这个项目有用，请给它一个 ⭐！

如有问题或建议，请通过以下方式联系：

- 🐛 GitHub Issues：[项目问题追踪](https://github.com/yeffky/mdpi-writer-mcp-server/issues)
- 💬 GitHub Discussions：[项目讨论区](https://github.com/yeffky/mdpi-writer-mcp-server/discussions)