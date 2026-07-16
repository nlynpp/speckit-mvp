/**
 * 项目导入、静态分析及RAG索引编排。
 */
const Project = require('../models/Project');
const File = require('../models/File');
const { DatabaseHelper } = require('../utils/database');
const { fileService } = require('./fileService');
const { ragService } = require('./ragService');
const { repositoryService } = require('./repositoryService');
const { logger } = require('../utils/logger');

class ProjectProcessor {
    async importProject(task) {
        const project = await Project.findById(task.project_id);
        await project.updateStatus('processing');

        await task.updateProgress(5, '正在准备项目目录');
        const { projectPath } = await repositoryService.prepareProject(project);

        await task.updateProgress(20, '正在扫描并解析代码文件');
        await this.clearGeneratedData(project.id);
        const analysis = await fileService.analyzeProjectFiles(
            project.id,
            projectPath
        );

        await task.updateProgress(45, '正在保存文件与代码结构');
        const files = await this.saveFiles(project.id, analysis.fileRecords);
        await project.updateStats({
            ...analysis.analysisResult,
            file_count: files.length,
            total_size: analysis.analysisResult.totalSize
        });
        const documentRecords = analysis.fileRecords.map((record, index) => ({
            ...record,
            file_id: files[index]?.id || null
        }));
        await fileService.createDocumentNodes(project.id, documentRecords);

        await task.updateProgress(60, '正在切分代码并生成向量');
        const ragStats = await ragService.indexProject(
            project.id,
            files,
            async (current, total, filePath) => {
                const progress = 60 + Math.floor((current / Math.max(total, 1)) * 15);
                await task.updateProgress(progress, `正在分块: ${filePath}`);
            }
        );

        await task.updateProgress(90, '正在保存项目统计信息');
        await project.updateStats({
            rag: ragStats
        });
        await project.updateStatus('completed');

        logger.info('项目后台分析完成', {
            projectId: project.id,
            taskId: task.id,
            files: files.length,
            chunks: ragStats.chunk_count
        });

        return {
            project_id: project.id,
            file_count: files.length,
            ...ragStats
        };
    }

    async reindexProject(task) {
        const project = await Project.findById(task.project_id);
        const files = await File.findByProject(project.id, {
            status: 'completed'
        });
        if (files.length === 0) {
            throw new Error('项目没有可用于重建索引的文件，请先重新导入');
        }

        await task.updateProgress(20, '正在重新切分项目代码');
        const ragStats = await ragService.indexProject(
            project.id,
            files,
            async (current, total, filePath) => {
                const progress = 20 + Math.floor((current / Math.max(total, 1)) * 55);
                await task.updateProgress(progress, `正在分块: ${filePath}`);
            }
        );

        await project.updateStats({ rag: ragStats });
        return {
            project_id: project.id,
            ...ragStats
        };
    }

    async saveFiles(projectId, fileRecords) {
        const files = [];
        for (const record of fileRecords) {
            const file = await File.create({
                project_id: projectId,
                relative_path: record.relative_path,
                absolute_path: record.absolute_path
            });
            await file.updateStatus(record.is_binary ? 'skipped' : 'completed');
            files.push(file);
        }
        return files;
    }

    async clearGeneratedData(projectId) {
        await DatabaseHelper.delete('rag_chunks', 'project_id = ?', [projectId]);
        await DatabaseHelper.delete('document_nodes', 'project_id = ?', [projectId]);
        await DatabaseHelper.delete('files', 'project_id = ?', [projectId]);
    }
}

const projectProcessor = new ProjectProcessor();

module.exports = { ProjectProcessor, projectProcessor };
