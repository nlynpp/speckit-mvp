/**
 * RAG代码块数据访问。
 */
const { database, DatabaseHelper } = require('../utils/database');

class RagChunk {
    static async replaceProjectChunks(projectId, chunks) {
        await database.transaction(async () => {
            await DatabaseHelper.delete('rag_chunks', 'project_id = ?', [projectId]);

            for (const chunk of chunks) {
                await DatabaseHelper.insert('rag_chunks', {
                    project_id: projectId,
                    file_id: chunk.file_id || null,
                    chunk_index: chunk.chunk_index,
                    relative_path: chunk.relative_path,
                    language: chunk.language || 'text',
                    start_line: chunk.start_line,
                    end_line: chunk.end_line,
                    content: chunk.content,
                    content_hash: chunk.content_hash,
                    embedding: JSON.stringify(chunk.embedding),
                    embedding_model: chunk.embedding_model
                });
            }
        });

        return chunks.length;
    }

    static async findByProject(projectId) {
        const rows = await DatabaseHelper.find(
            'rag_chunks',
            'project_id = ?',
            [projectId],
            'relative_path ASC, chunk_index ASC'
        );

        return rows.map(row => ({
            ...row,
            embedding: JSON.parse(row.embedding || '[]')
        }));
    }

    static async countByProject(projectId) {
        const row = await database.get(
            'SELECT COUNT(*) AS count FROM rag_chunks WHERE project_id = ?',
            [projectId]
        );
        return row?.count || 0;
    }

    static async saveQuery(data) {
        return DatabaseHelper.insert('rag_queries', {
            project_id: data.project_id,
            question: data.question,
            answer: data.answer,
            sources: JSON.stringify(data.sources || []),
            model_name: data.model_name || null
        });
    }
}

module.exports = RagChunk;
