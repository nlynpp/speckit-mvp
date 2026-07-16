const test = require('node:test');
const assert = require('node:assert/strict');
const { CodeChunker } = require('../src/services/codeChunker');

test('代码分块保留路径、行号和重叠上下文', () => {
    const content = Array.from(
        { length: 20 },
        (_, index) => `const value${index + 1} = ${index + 1};`
    ).join('\n');
    const chunker = new CodeChunker({ chunkSize: 100, overlap: 30 });
    const chunks = chunker.split(content, {
        relativePath: 'src/example.js',
        language: 'javascript'
    });

    assert.ok(chunks.length > 1);
    assert.equal(chunks[0].relative_path, 'src/example.js');
    assert.equal(chunks[0].start_line, 1);
    assert.ok(chunks[1].start_line <= chunks[0].end_line);
    assert.ok(chunks.every(chunk => chunk.content_hash.length === 64));
});

test('空内容不产生代码块', () => {
    const chunker = new CodeChunker();
    assert.deepEqual(chunker.split('   \n', {
        relativePath: 'empty.js'
    }), []);
});

test('超长单行代码也会被限制在分块大小内', () => {
    const chunker = new CodeChunker({ chunkSize: 100, overlap: 10 });
    const chunks = chunker.split('x'.repeat(350), {
        relativePath: 'dist/minified.js',
        language: 'javascript'
    });

    assert.ok(chunks.length >= 4);
    assert.ok(chunks.every(chunk => chunk.content.length <= 100));
    assert.ok(chunks.every(chunk =>
        chunk.start_line === 1 && chunk.end_line === 1
    ));
});
