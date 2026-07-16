const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const dbPath = path.join(
    os.tmpdir(),
    `speckit-rag-test-${process.pid}-${Date.now()}.db`
);
process.env.DB_PATH = dbPath;

const { database } = require('../src/utils/database');
const Project = require('../src/models/Project');
const { RagService } = require('../src/services/ragService');

test('RAG把检索到的相关代码和路径传入大模型', async () => {
    await database.initialize();

    const project = await Project.create({
        name: `rag-pipeline-${Date.now()}`,
        type: 'local',
        source_path: '/tmp/example'
    });

    let capturedContext = '';
    let capturedRerankDocuments = [];
    const requestedEmbeddingModels = [];
    const fakeAiService = {
        modelName: 'fake-code-model',
        async generateEmbeddings(texts, options = {}) {
            requestedEmbeddingModels.push(options.model);
            return texts.map(text => {
                const normalized = text.toLowerCase();
                return [
                    normalized.includes('authenticate') ||
                    normalized.includes('认证') ? 1 : 0,
                    normalized.includes('calculate') ||
                    normalized.includes('计算') ? 1 : 0
                ];
            });
        },
        async rerankDocuments(query, documents, options = {}) {
            capturedRerankDocuments = documents;
            const results = documents
                .map((document, index) => ({
                    index,
                    relevance_score: document.includes('authenticate')
                        ? 0.98
                        : 0.05
                }))
                .sort((left, right) =>
                    right.relevance_score - left.relevance_score
                )
                .slice(0, options.topN);
            return {
                model: 'BAAI/bge-reranker-v2-m3',
                results
            };
        },
        async answerCodeQuestion({ context }) {
            capturedContext = context;
            return {
                content: '认证逻辑位于 auth.js。',
                model: this.modelName
            };
        }
    };

    const service = new RagService({
        aiService: fakeAiService,
        embeddingModel: 'text-embedding-v2',
        chunkSize: 200,
        overlap: 20,
        topK: 1
    });
    const files = [
        {
            id: null,
            status: 'completed',
            language: 'javascript',
            file_size: 100,
            relative_path: 'src/auth.js',
            async readContent() {
                return 'function authenticate(token) { return verify(token); }';
            }
        },
        {
            id: null,
            status: 'completed',
            language: 'javascript',
            file_size: 100,
            relative_path: 'src/math.js',
            async readContent() {
                return 'function calculate(a, b) { return a + b; }';
            }
        }
    ];

    const stats = await service.indexProject(project.id, files);
    const result = await service.queryProject(project, '认证逻辑如何实现？');

    assert.equal(stats.chunk_count, 2);
    assert.equal(result.sources[0].path, 'src/auth.js');
    assert.match(capturedContext, /src\/auth\.js/);
    assert.match(capturedContext, /authenticate/);
    assert.doesNotMatch(capturedContext, /calculate/);
    assert.equal(capturedRerankDocuments.length, 2);
    assert.equal(
        result.retrieval.rerank_model,
        'BAAI/bge-reranker-v2-m3'
    );
    assert.deepEqual(requestedEmbeddingModels, [
        'text-embedding-v2',
        'text-embedding-v2'
    ]);
});

test.after(async () => {
    await database.close();
    fs.rmSync(dbPath, { force: true });
});
