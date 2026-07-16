const test = require('node:test');
const assert = require('node:assert/strict');
const { RagService } = require('../src/services/ragService');
const { AIService } = require('../src/services/aiService');

test('余弦相似度能够区分同向和正交向量', () => {
    const service = new RagService();
    assert.equal(service.cosineSimilarity([1, 0], [1, 0]), 1);
    assert.equal(service.cosineSimilarity([1, 0], [0, 1]), 0);
});

test('维度不一致时相似度为0', () => {
    const service = new RagService();
    assert.equal(service.cosineSimilarity([1, 2], [1]), 0);
});

test('Embedding请求按条数和总字符数分批', () => {
    const service = new AIService();
    const inputs = Array.from({ length: 12 }, () => 'x'.repeat(2500));
    const batches = service.createEmbeddingBatches(inputs, {
        batchSize: 10,
        maxBatchChars: 8000,
        maxInputChars: 3000
    });

    assert.equal(batches.flat().length, inputs.length);
    assert.ok(batches.every(batch => batch.length <= 10));
    assert.ok(batches.every(batch =>
        batch.reduce((total, text) => total + text.length, 0) <= 8000
    ));
});

test('Embedding支持独立于聊天模型的服务地址和密钥', () => {
    const previousEndpoint = process.env.RAG_EMBEDDING_API_ENDPOINT;
    const previousKey = process.env.RAG_EMBEDDING_API_KEY;

    try {
        process.env.RAG_EMBEDDING_API_ENDPOINT =
            'https://api.siliconflow.cn/v1/';
        process.env.RAG_EMBEDDING_API_KEY = 'sf-test-secret';
        const service = new AIService();

        assert.equal(
            service.embeddingApiEndpoint,
            'https://api.siliconflow.cn/v1'
        );
        assert.equal(service.embeddingApiKey, 'sf-test-secret');
        assert.equal(
            service.rerankApiEndpoint,
            'https://api.siliconflow.cn/v1'
        );
        assert.equal(service.rerankApiKey, 'sf-test-secret');
    } finally {
        restoreEnvironment(
            'RAG_EMBEDDING_API_ENDPOINT',
            previousEndpoint
        );
        restoreEnvironment('RAG_EMBEDDING_API_KEY', previousKey);
    }
});

function restoreEnvironment(name, value) {
    if (value === undefined) {
        delete process.env[name];
    } else {
        process.env[name] = value;
    }
}
