/**
 * 使用系统Git命令准备待分析项目。
 */
const path = require('path');
const fs = require('fs').promises;
const { execFile } = require('child_process');
const { promisify } = require('util');
const { ValidationError, NotFoundError } = require('../utils/errorHandler');
const { logger } = require('../utils/logger');

const execFileAsync = promisify(execFile);

class RepositoryService {
    constructor() {
        this.tempDir = process.env.TEMP_DIR || './temp';
        this.timeout = parseInt(process.env.GIT_CLONE_TIMEOUT) || 300000;
    }

    async prepareProject(project) {
        if (project.type === 'local') {
            const localPath = path.resolve(project.source_path);
            await this.validateDirectory(localPath);
            return { projectPath: localPath, cloned: false };
        }

        if (project.type !== 'git') {
            throw new ValidationError(`不支持的项目类型: ${project.type}`);
        }

        const targetDir = path.resolve(this.tempDir, 'projects', String(project.id));
        await fs.rm(targetDir, { recursive: true, force: true });
        await fs.mkdir(path.dirname(targetDir), { recursive: true });

        const args = ['clone', '--depth', '1', '--single-branch'];
        if (project.branch) {
            args.push('--branch', project.branch);
        }
        args.push(project.source_path, targetDir);

        logger.info('开始克隆项目仓库', {
            projectId: project.id,
            source: project.source_path,
            branch: project.branch || 'default'
        });

        try {
            await execFileAsync('git', args, {
                timeout: this.timeout,
                maxBuffer: 10 * 1024 * 1024
            });
        } catch (error) {
            const detail = error.stderr?.trim() || error.message;
            throw new Error(`Git克隆失败: ${detail}`);
        }

        return { projectPath: targetDir, cloned: true };
    }

    async validateDirectory(directoryPath) {
        try {
            const stats = await fs.stat(directoryPath);
            if (!stats.isDirectory()) {
                throw new ValidationError('本地项目路径不是目录');
            }
            await fs.access(directoryPath);
        } catch (error) {
            if (error.code === 'ENOENT') {
                throw new NotFoundError('容器内找不到本地项目目录');
            }
            throw error;
        }
    }
}

const repositoryService = new RepositoryService();

module.exports = { RepositoryService, repositoryService };
