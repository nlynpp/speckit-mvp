/**
 * 面向代码文件的行级分块器。
 *
 * 保留文件路径与起止行号，并通过字符重叠减少跨块语义丢失。
 */
const crypto = require('crypto');

class CodeChunker {
    constructor(options = {}) {
        this.chunkSize = options.chunkSize || parseInt(process.env.RAG_CHUNK_SIZE) || 2400;
        this.overlap = options.overlap || parseInt(process.env.RAG_CHUNK_OVERLAP) || 300;
    }

    split(content, metadata = {}) {
        if (!content || !content.trim()) {
            return [];
        }

        const lines = content.split(/\r?\n/);
        const segments = [];
        lines.forEach((line, lineIndex) => {
            if (line.length <= this.chunkSize) {
                segments.push({ content: line, line: lineIndex + 1 });
                return;
            }

            for (let offset = 0; offset < line.length; offset += this.chunkSize) {
                segments.push({
                    content: line.slice(offset, offset + this.chunkSize),
                    line: lineIndex + 1
                });
            }
        });
        const chunks = [];
        let start = 0;

        while (start < segments.length) {
            let end = start;
            let size = 0;

            while (end < segments.length) {
                const nextSize = segments[end].content.length + 1;
                if (end > start && size + nextSize > this.chunkSize) {
                    break;
                }
                size += nextSize;
                end++;
            }

            const chunkContent = segments
                .slice(start, end)
                .map(segment => segment.content)
                .join('\n')
                .trim();
            if (chunkContent) {
                chunks.push({
                    chunk_index: chunks.length,
                    relative_path: metadata.relativePath,
                    language: metadata.language || 'text',
                    start_line: segments[start].line,
                    end_line: segments[end - 1].line,
                    content: chunkContent,
                    content_hash: crypto
                        .createHash('sha256')
                        .update(chunkContent)
                        .digest('hex')
                });
            }

            if (end >= segments.length) {
                break;
            }

            let overlapSize = 0;
            let nextStart = end;
            while (nextStart > start + 1 && overlapSize < this.overlap) {
                nextStart--;
                overlapSize += segments[nextStart].content.length + 1;
            }
            start = Math.max(start + 1, nextStart);
        }

        return chunks;
    }
}

module.exports = { CodeChunker };
