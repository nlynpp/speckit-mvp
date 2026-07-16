const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const testDirectory = __dirname;
const testFiles = fs.readdirSync(testDirectory)
    .filter(fileName => fileName.endsWith('.test.js'))
    .sort();

for (const testFile of testFiles) {
    const result = spawnSync(
        process.execPath,
        [path.join(testDirectory, testFile)],
        { stdio: 'inherit' }
    );

    if (result.error) {
        throw result.error;
    }
    if (result.status !== 0) {
        process.exit(result.status || 1);
    }
}
