# TinyCodeBase Speckit MVP

一个可导入 Git 仓库或本地代码目录，并通过 RAG 向大模型提供相关代码上下文的轻量级代码分析系统。

## 当前功能

- 导入 Git 仓库或容器内的本地目录
- 后台任务克隆、扫描和分析代码文件
- 按代码行切分文档并保留文件路径、起止行号
- 使用 OpenAI 兼容接口生成向量
- 基于余弦相似度检索项目内的 Top-K 代码片段
- 将检索结果连同用户问题传给大模型
- 在回答中展示引用文件、行号和相关度
- 在 Web 页面查看任务进度和执行代码分析

## RAG 工作流程

```text
导入项目
  -> 后台 Worker 获取 import 任务
  -> 克隆 Git 仓库或读取本地目录
  -> 扫描并保存文件元数据
  -> 按行切分代码
  -> Embedding
  -> 保存到 SQLite rag_chunks

用户提出代码分析任务
  -> 对问题生成 Embedding
  -> 在当前项目中计算余弦相似度
  -> 选出 Top-K 相关代码片段
  -> 拼接路径、行号和源代码上下文
  -> 调用聊天模型
  -> 返回回答与引用来源
```

RAG 的核心实现位于：

- `backend/src/services/codeChunker.js`：代码切分
- `backend/src/services/ragService.js`：索引、检索和上下文组装
- `backend/src/services/aiService.js`：Embedding 和聊天模型调用
- `backend/src/services/projectProcessor.js`：项目导入与索引流水线
- `backend/src/workers/taskWorker.js`：后台任务执行器
- `backend/src/models/RagChunk.js`：向量片段持久化

## Docker 启动

### 1. 配置模型

编辑仓库根目录的 `TinyCodeBase/.env`：

```env
OPENAI_API_ENDPOINT=https://api.openai.com/v1
OPENAI_API_KEY=your-real-api-key
MODEL_NAME=gpt-4o-mini

RAG_EMBEDDING_API_ENDPOINT=https://api.siliconflow.cn/v1
RAG_EMBEDDING_API_KEY=your-siliconflow-api-key
RAG_EMBEDDING_MODEL=BAAI/bge-m3
RAG_RERANK_API_ENDPOINT=https://api.siliconflow.cn/v1
RAG_RERANK_MODEL=BAAI/bge-reranker-v2-m3

RAG_RERANK_CANDIDATE_K=30
RAG_TOP_K=10
RAG_CHUNK_SIZE=2400
RAG_CHUNK_OVERLAP=300
RAG_MAX_CONTEXT_CHARS=30000
```

也可以使用支持 `/chat/completions` 和 `/embeddings` 的 OpenAI 兼容服务，但聊天模型与向量模型必须在该服务中真实可用。

### 2. 构建并启动

```powershell
cd TinyCodeBase/speckit-mvp
docker compose up -d --build
docker compose ps
```

打开 <http://127.0.0.1:3001>。

修改 `.env` 后需要重建容器环境变量：

```powershell
docker compose up -d --force-recreate web
```

### 3. 查看日志

```powershell
docker compose logs -f web
```

日志会显示项目导入、后台任务、Embedding、检索和模型调用错误。按 `Ctrl+C` 只会退出日志跟踪，不会停止容器。

## 使用方法

1. 在“导入项目”页面填写 Git 地址并提交。
2. 等待后台任务完成，项目状态变为 `completed`。
3. 打开“AI代码分析”页面。
4. 选择项目并输入任务，例如“认证中间件如何校验用户身份？是否有越权风险？”。
5. 系统检索相关代码，并把代码路径、行号和内容传给大模型。
6. 页面展示模型回答及本次检索引用的代码来源。

本地目录是指容器内可访问的路径。若要分析 Windows 宿主机目录，需要先在 `docker-compose.yml` 的 `volumes` 中挂载，例如：

```yaml
services:
  web:
    volumes:
      - E:/projects/example:/workspace/example:ro
```

然后在导入表单中填写 `/workspace/example`。

## RAG API

### 查看索引状态

```http
GET /api/v1/rag/projects/:projectId/stats
```

### 发起代码分析

```http
POST /api/v1/rag/projects/:projectId/query
Content-Type: application/json

{
  "question": "这个项目如何处理用户认证？",
  "top_k": 5
}
```

响应中的 `answer` 是模型回答，`sources` 包含引用文件、起止行号和相似度。

### 重建索引

```http
POST /api/v1/rag/projects/:projectId/reindex
```

该接口返回后台任务 ID，可通过以下接口查询进度：

```http
GET /api/v1/tasks/:taskId
```

## 测试

在 Docker 环境中运行：

```powershell
docker compose exec web npm test
```

测试覆盖代码分块、余弦相似度，以及“检索到相关代码并将其交给 LLM”的完整 RAG 流程。

## 技术栈

- 后端：Node.js 18、Express
- 前端：原生 HTML、CSS、JavaScript
- 数据库：SQLite
- 模型接口：OpenAI 兼容 Chat Completions 与 Embeddings API
- 部署：Docker Compose

## 当前边界

这是面向学习和中小型代码库的 MVP：

- Worker 与 Web 服务运行在同一进程中，任务串行执行。
- Embedding 以 JSON 存在 SQLite 中，检索时在内存中计算相似度。
- 更新仓库内容后需要执行重新导入或重建索引。
- 大型仓库建议后续接入 Qdrant、Milvus、pgvector 等向量数据库，并拆分独立任务队列。

数据库、临时仓库、导出文件和日志分别保存在 Docker 命名卷中。停止容器不会删除数据；只有显式删除命名卷才会清空数据库。
