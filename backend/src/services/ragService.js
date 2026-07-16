/**
 * RAG索引与问答服务。
 */
const { aiService } = require('./aiService');
const { CodeChunker } = require('./codeChunker');
const RagChunk = require('../models/RagChunk');
const { logger } = require('../utils/logger');
const { ValidationError } = require('../utils/errorHandler');

class RagService {
    constructor(options = {}) {
        this.aiService = options.aiService || aiService;
        this.embeddingModel =
            options.embeddingModel ||
            process.env.RAG_EMBEDDING_MODEL ||
            'text-embedding-3-small';
        this.topK = options.topK || parseInt(process.env.RAG_TOP_K) || 10;
        this.rerankCandidateK =
            options.rerankCandidateK ||
            parseInt(process.env.RAG_RERANK_CANDIDATE_K) ||
            30;
        this.maxContextChars =
            options.maxContextChars ||
            parseInt(process.env.RAG_MAX_CONTEXT_CHARS) ||
            30000;
        this.chunker = new CodeChunker(options);
    }

    async indexProject(projectId, files, onProgress = async () => {}) {
        const chunks = [];
        const readableFiles = files.filter(file =>
            file &&
            file.status !== 'skipped' &&
            file.language !== 'binary' &&
            file.file_size <= 1024 * 1024
        );

        for (let index = 0; index < readableFiles.length; index++) {
            const file = readableFiles[index];
            try {
                const content = await file.readContent();
                const fileChunks = this.chunker.split(content, {
                    relativePath: file.relative_path,
                    language: file.language
                });

                for (const chunk of fileChunks) {
                    chunks.push({
                        ...chunk,
                        file_id: file.id
                    });
                }
            } catch (error) {
                logger.warn('RAG跳过不可读文件', {
                    projectId,
                    file: file.relative_path,
                    error: error.message
                });
            }

            await onProgress(index + 1, readableFiles.length, file.relative_path);
        }

        if (chunks.length === 0) {
            throw new ValidationError('项目中没有可建立RAG索引的文本或代码文件');
        }

        const embeddingInputs = chunks.map(chunk =>
            `文件路径: ${chunk.relative_path}\n语言: ${chunk.language}\n代码:\n${chunk.content}`
        );
        const embeddings = await this.aiService.generateEmbeddings(
            embeddingInputs,
            { model: this.embeddingModel }
        );

        const indexedChunks = chunks.map((chunk, index) => ({
            ...chunk,
            embedding: embeddings[index],
            embedding_model: this.embeddingModel
        }));

        await RagChunk.replaceProjectChunks(projectId, indexedChunks);
        logger.info('RAG索引构建完成', {
            projectId,
            files: readableFiles.length,
            chunks: indexedChunks.length,
            embeddingModel: this.embeddingModel
        });

        return {
            file_count: readableFiles.length,
            chunk_count: indexedChunks.length,
            embedding_model: this.embeddingModel
        };
    }

    async queryProject(project, question, options = {}) {
        const chunks = await RagChunk.findByProject(project.id);
        if (chunks.length === 0) {
            throw new ValidationError('项目尚未建立RAG索引，请先完成项目导入');
        }

        const indexedEmbeddingModel =
            chunks[0].embedding_model ||
            this.embeddingModel;
        if (indexedEmbeddingModel !== this.embeddingModel) {
            throw new ValidationError(
                `当前Embedding模型为 ${this.embeddingModel}，` +
                `项目索引使用 ${indexedEmbeddingModel}，请先重建RAG索引`
            );
        }
        const [queryEmbedding] = await this.aiService.generateEmbeddings(
            [question],
            { model: this.embeddingModel }
        );
        const indexedDimensions = chunks[0].embedding?.length || 0;
        if (!indexedDimensions ||
            queryEmbedding.length !== indexedDimensions) {
            throw new ValidationError(
                `查询向量维度 ${queryEmbedding.length} 与索引维度 ` +
                `${indexedDimensions} 不一致，请重建RAG索引`
            );
        }
        const topK = Math.min(
            Math.max(parseInt(options.topK) || this.topK, 1),
            20
        );
        const candidateK = Math.min(
            chunks.length,
            Math.max(
                topK,
                parseInt(options.candidateK) || this.rerankCandidateK
            )
        );

        const vectorCandidates = chunks
            .map(chunk => ({
                ...chunk,
                score: this.cosineSimilarity(queryEmbedding, chunk.embedding)
            }))
            .sort((a, b) => b.score - a.score)
            .slice(0, candidateK);
        const rerankDocuments = vectorCandidates.map(chunk => [
            `文件: ${chunk.relative_path}`,
            `行号: ${chunk.start_line}-${chunk.end_line}`,
            `语言: ${chunk.language}`,
            chunk.content
        ].join('\n'));
        const rerankResult = await this.aiService.rerankDocuments(
            question,
            rerankDocuments,
            { topN: topK }
        );
        const matches = rerankResult.results
            .map(result => {
                const candidate = vectorCandidates[result.index];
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

        const contextParts = [];
        const sources = [];
        let contextLength = 0;

        for (const match of matches) {
            const block = [
                `文件: ${match.relative_path}`,
                `行号: ${match.start_line}-${match.end_line}`,
                `语言: ${match.language}`,
                '```',
                match.content,
                '```'
            ].join('\n');

            if (contextParts.length > 0 &&
                contextLength + block.length > this.maxContextChars) {
                break;
            }

            contextParts.push(block);
            contextLength += block.length;
            sources.push({
                chunk_id: match.id,
                path: match.relative_path,
                language: match.language,
                start_line: match.start_line,
                end_line: match.end_line,
                score: Number(match.score.toFixed(4)),
                vector_score: Number(match.vector_score.toFixed(4))
            });
        }

        const result = await this.aiService.answerCodeQuestion({
            projectName: project.name,
            question,
            context: contextParts.join('\n\n---\n\n')
        });

        await RagChunk.saveQuery({
            project_id: project.id,
            question,
            answer: result.content,
            sources,
            model_name: result.model || this.aiService.modelName
        });

        return {
            answer: result.content,
            sources,
            retrieval: {
                indexed_chunks: chunks.length,
                candidate_chunks: vectorCandidates.length,
                retrieved_chunks: sources.length,
                embedding_model: this.embeddingModel,
                rerank_model: rerankResult.model
            },
            model: result.model || this.aiService.modelName
        };
    }

    cosineSimilarity(left, right) {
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
}

const ragService = new RagService();

module.exports = { RagService, ragService };
