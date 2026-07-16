#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const dotenv = require('dotenv');

const tinyCodeBaseEnv = path.resolve(__dirname, '../../..', '.env');
dotenv.config({ path: tinyCodeBaseEnv });
dotenv.config();

const { CodeChunker } = require('../src/services/codeChunker');
const { aiService } = require('../src/services/aiService');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const DATASET_PATH = path.resolve(__dirname, 'qa_eval.jsonl');
const DEFAULT_CANDIDATE_K = parseInt(process.env.RAG_RERANK_CANDIDATE_K, 10) || 30;
const DEFAULT_TOP_K = parseInt(process.env.RAG_TOP_K, 10) || 10;

const INDEX_DIRS = [
    path.join(PROJECT_ROOT, 'src'),
    path.resolve(PROJECT_ROOT, '../frontend/public/js')
];

const TEXT_EXTENSIONS = new Set(['.js', '.json']);

function parseArgs(argv) {
    const args = {
        candidateK: DEFAULT_CANDIDATE_K,
        topK: DEFAULT_TOP_K,
        limit: null,
        output: null
    };

    for (let index = 0; index < argv.length; index++) {
        const arg = argv[index];
        if (arg === '--candidate-k') {
            args.candidateK = parseInt(argv[++index], 10);
        } else if (arg === '--top-k') {
            args.topK = parseInt(argv[++index], 10);
        } else if (arg === '--limit') {
            args.limit = parseInt(argv[++index], 10);
        } else if (arg === '--output') {
            args.output = argv[++index];
        }
    }

    args.candidateK = Math.max(args.topK, args.candidateK || DEFAULT_CANDIDATE_K);
    args.topK = Math.max(1, args.topK || DEFAULT_TOP_K);
    return args;
}

function readJsonl(filePath) {
    return fs.readFileSync(filePath, 'utf8')
        .replace(/^\uFEFF/, '')
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line, index) => {
            try {
                return JSON.parse(line);
            } catch (error) {
                throw new Error(`Invalid JSONL at line ${index + 1}: ${error.message}`);
            }
        });
}

function walkFiles(directory) {
    if (!fs.existsSync(directory)) {
        return [];
    }

    const entries = fs.readdirSync(directory, { withFileTypes: true });
    const files = [];

    for (const entry of entries) {
        const absolutePath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            files.push(...walkFiles(absolutePath));
        } else if (entry.isFile() && TEXT_EXTENSIONS.has(path.extname(entry.name))) {
            files.push(absolutePath);
        }
    }

    return files;
}

function normalizeRelativePath(absolutePath) {
    return path.relative(path.resolve(PROJECT_ROOT, '..'), absolutePath)
        .split(path.sep)
        .join('/');
}

function detectLanguage(filePath) {
    const extension = path.extname(filePath);
    if (extension === '.js') {
        return 'javascript';
    }
    if (extension === '.json') {
        return 'json';
    }
    return 'text';
}

function buildChunks() {
    const chunker = new CodeChunker();
    const files = INDEX_DIRS.flatMap(walkFiles).sort();
    const chunks = [];

    for (const filePath of files) {
        const content = fs.readFileSync(filePath, 'utf8');
        const relativePath = normalizeRelativePath(filePath);
        const fileChunks = chunker.split(content, {
            relativePath,
            language: detectLanguage(filePath)
        });

        for (const chunk of fileChunks) {
            chunks.push({
                ...chunk,
                id: chunks.length + 1,
                file_id: null
            });
        }
    }

    return chunks;
}

function embeddingText(chunk) {
    return [
        `File path: ${chunk.relative_path}`,
        `Language: ${chunk.language}`,
        'Code:',
        chunk.content
    ].join('\n');
}

function rerankText(chunk) {
    return [
        `File: ${chunk.relative_path}`,
        `Lines: ${chunk.start_line}-${chunk.end_line}`,
        `Language: ${chunk.language}`,
        chunk.content
    ].join('\n');
}

function cosineSimilarity(left, right) {
    if (!left?.length || left.length !== right?.length) {
        return 0;
    }

    let dot = 0;
    let leftNorm = 0;
    let rightNorm = 0;
    for (let index = 0; index < left.length; index++) {
        dot += left[index] * right[index];
        leftNorm += left[index] * left[index];
        rightNorm += right[index] * right[index];
    }

    if (!leftNorm || !rightNorm) {
        return 0;
    }
    return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

function overlapsExpected(result, expected) {
    return expected.some(target =>
        result.relative_path === target.path &&
        result.start_line <= target.end_line &&
        result.end_line >= target.start_line
    );
}

function firstHitRank(results, expected) {
    const index = results.findIndex(result => overlapsExpected(result, expected));
    return index === -1 ? null : index + 1;
}

function percentile(values, percentileValue) {
    if (values.length === 0) {
        return 0;
    }
    const sorted = [...values].sort((a, b) => a - b);
    const index = Math.ceil((percentileValue / 100) * sorted.length) - 1;
    return sorted[Math.min(Math.max(index, 0), sorted.length - 1)];
}

function summarize(records, topK) {
    const total = records.length;
    const ranks = records.map(record => record.firstHitRank).filter(rank => rank !== null);
    const latencies = records.map(record => record.latencyMs);

    return {
        total,
        top1: records.filter(record => record.firstHitRank === 1).length,
        hitRateAt5: records.filter(record =>
            record.firstHitRank !== null && record.firstHitRank <= Math.min(5, topK)
        ).length,
        hitRateAt10: records.filter(record =>
            record.firstHitRank !== null && record.firstHitRank <= Math.min(10, topK)
        ).length,
        missed: records.filter(record => record.firstHitRank === null).length,
        mrr: total
            ? records.reduce((sum, record) =>
                sum + (record.firstHitRank ? 1 / record.firstHitRank : 0), 0) / total
            : 0,
        latencyMs: {
            avg: latencies.reduce((sum, value) => sum + value, 0) / Math.max(latencies.length, 1),
            p50: percentile(latencies, 50),
            p95: percentile(latencies, 95),
            max: Math.max(...latencies)
        },
        ranks
    };
}

function formatPercent(numerator, total) {
    return total ? `${(numerator / total * 100).toFixed(2)}%` : '0.00%';
}

function printSummary(label, summary) {
    console.log(`\n${label}`);
    console.log(`  Top-1:       ${summary.top1}/${summary.total} (${formatPercent(summary.top1, summary.total)})`);
    console.log(`  HitRate@5:   ${summary.hitRateAt5}/${summary.total} (${formatPercent(summary.hitRateAt5, summary.total)})`);
    console.log(`  HitRate@10:  ${summary.hitRateAt10}/${summary.total} (${formatPercent(summary.hitRateAt10, summary.total)})`);
    console.log(`  MRR:         ${summary.mrr.toFixed(4)}`);
    console.log(`  Missed:      ${summary.missed}/${summary.total}`);
    console.log(
        `  Latency ms:  avg=${summary.latencyMs.avg.toFixed(2)} ` +
        `p50=${summary.latencyMs.p50.toFixed(2)} ` +
        `p95=${summary.latencyMs.p95.toFixed(2)} ` +
        `max=${summary.latencyMs.max.toFixed(2)}`
    );
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const dataset = readJsonl(DATASET_PATH).slice(0, args.limit || undefined);
    const chunks = buildChunks();

    console.log(`Dataset: ${dataset.length} questions`);
    console.log(`Index files from: ${INDEX_DIRS.map(dir => path.relative(PROJECT_ROOT, dir)).join(', ')}`);
    console.log(`Chunks: ${chunks.length}`);
    console.log(`Embedding model: ${process.env.RAG_EMBEDDING_MODEL || 'text-embedding-3-small'}`);
    console.log(`Rerank model: ${process.env.RAG_RERANK_MODEL || 'BAAI/bge-reranker-v2-m3'}`);
    console.log(`candidateK=${args.candidateK}, topK=${args.topK}`);

    const indexStart = performance.now();
    const chunkEmbeddings = await aiService.generateEmbeddings(
        chunks.map(embeddingText),
        { model: process.env.RAG_EMBEDDING_MODEL }
    );
    chunks.forEach((chunk, index) => {
        chunk.embedding = chunkEmbeddings[index];
    });

    const indexLatencyMs = performance.now() - indexStart;

    const denseRecords = [];
    const rerankRecords = [];

    for (let index = 0; index < dataset.length; index++) {
        const item = dataset[index];

        const queryEmbeddingStart = performance.now();
        const [queryEmbedding] = await aiService.generateEmbeddings(
            [item.question],
            { model: process.env.RAG_EMBEDDING_MODEL }
        );
        const queryEmbeddingMs = performance.now() - queryEmbeddingStart;

        const denseStart = performance.now();
        const candidates = chunks
            .map(chunk => ({
                ...chunk,
                score: cosineSimilarity(queryEmbedding, chunk.embedding)
            }))
            .sort((a, b) => b.score - a.score)
            .slice(0, args.candidateK);
        const denseResults = candidates.slice(0, args.topK);
        const denseScoreMs = performance.now() - denseStart;
        const denseLatencyMs = queryEmbeddingMs + denseScoreMs;

        denseRecords.push({
            id: item.id,
            firstHitRank: firstHitRank(denseResults, item.expected),
            latencyMs: denseLatencyMs,
            queryEmbeddingMs,
            denseScoreMs,
            topPath: denseResults[0]?.relative_path
        });

        const rerankStart = performance.now();
        const rerankResult = await aiService.rerankDocuments(
            item.question,
            candidates.map(rerankText),
            { topN: args.topK }
        );
        const rerankedResults = rerankResult.results
            .map(result => {
                const candidate = candidates[result.index];
                if (!candidate) {
                    return null;
                }
                return {
                    ...candidate,
                    vector_score: candidate.score,
                    score: result.relevance_score
                };
            })
            .filter(Boolean);
        const rerankLatencyMs = performance.now() - rerankStart;

        rerankRecords.push({
            id: item.id,
            firstHitRank: firstHitRank(rerankedResults, item.expected),
            latencyMs: denseLatencyMs + rerankLatencyMs,
            queryEmbeddingMs,
            denseScoreMs,
            rerankOnlyMs: rerankLatencyMs,
            topPath: rerankedResults[0]?.relative_path
        });

        if ((index + 1) % 10 === 0 || index + 1 === dataset.length) {
            console.log(`Processed ${index + 1}/${dataset.length}`);
        }
    }

    const denseSummary = summarize(denseRecords, args.topK);
    const rerankSummary = summarize(rerankRecords, args.topK);
    const rerankOnlyLatencies = rerankRecords.map(record => record.rerankOnlyMs);

    printSummary('Dense only', denseSummary);
    printSummary('Dense + Reranker', rerankSummary);

    const top1Delta = rerankSummary.top1 - denseSummary.top1;
    const hit10Delta = rerankSummary.hitRateAt10 - denseSummary.hitRateAt10;
    console.log('\nDelta');
    console.log(`  Top-1:       ${top1Delta >= 0 ? '+' : ''}${top1Delta} questions`);
    console.log(`  HitRate@10:  ${hit10Delta >= 0 ? '+' : ''}${hit10Delta} questions`);
    console.log(`  MRR:         ${(rerankSummary.mrr - denseSummary.mrr).toFixed(4)}`);
    console.log(`  Avg latency: ${(rerankSummary.latencyMs.avg - denseSummary.latencyMs.avg).toFixed(2)} ms`);
    console.log(
        `  Rerank-only latency ms: avg=${(rerankOnlyLatencies.reduce((sum, value) => sum + value, 0) / Math.max(rerankOnlyLatencies.length, 1)).toFixed(2)} ` +
        `p50=${percentile(rerankOnlyLatencies, 50).toFixed(2)} ` +
        `p95=${percentile(rerankOnlyLatencies, 95).toFixed(2)}`
    );
    console.log(`\nIndex embedding setup latency: ${indexLatencyMs.toFixed(2)} ms`);

    const report = {
        generated_at: new Date().toISOString(),
        dataset_path: path.relative(PROJECT_ROOT, DATASET_PATH),
        dataset_size: dataset.length,
        indexed_chunks: chunks.length,
        candidate_k: args.candidateK,
        top_k: args.topK,
        embedding_model: process.env.RAG_EMBEDDING_MODEL || 'text-embedding-3-small',
        rerank_model: process.env.RAG_RERANK_MODEL || 'BAAI/bge-reranker-v2-m3',
        index_embedding_setup_latency_ms: Number(indexLatencyMs.toFixed(2)),
        dense: denseSummary,
        reranker: rerankSummary,
        records: {
            dense: denseRecords,
            reranker: rerankRecords
        }
    };

    if (args.output) {
        const outputPath = path.resolve(PROJECT_ROOT, args.output);
        fs.mkdirSync(path.dirname(outputPath), { recursive: true });
        fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
        console.log(`Report written to ${path.relative(PROJECT_ROOT, outputPath)}`);
    }
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
