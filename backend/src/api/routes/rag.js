/**
 * 项目级RAG代码分析接口。
 */
const express = require('express');
const Project = require('../../models/Project');
const ProcessingTask = require('../../models/ProcessingTask');
const RagChunk = require('../../models/RagChunk');
const { ragService } = require('../../services/ragService');

const router = express.Router();

router.get('/projects/:projectId/stats', async (req, res) => {
    try {
        const projectId = parseProjectId(req.params.projectId);
        await Project.findById(projectId);
        const chunkCount = await RagChunk.countByProject(projectId);

        res.json({
            success: true,
            data: {
                project_id: projectId,
                indexed: chunkCount > 0,
                chunk_count: chunkCount
            }
        });
    } catch (error) {
        handleError(error, res, '获取RAG索引状态失败');
    }
});

router.post('/projects/:projectId/query', async (req, res) => {
    try {
        const projectId = parseProjectId(req.params.projectId);
        const question = String(req.body.question || '').trim();
        if (question.length < 3 || question.length > 2000) {
            return res.status(400).json({
                success: false,
                message: '分析任务长度必须在3到2000个字符之间'
            });
        }

        const project = await Project.findById(projectId);
        const result = await ragService.queryProject(project, question, {
            topK: req.body.top_k
        });

        res.json({
            success: true,
            data: {
                project_id: projectId,
                project_name: project.name,
                question,
                ...result
            }
        });
    } catch (error) {
        handleError(error, res, 'RAG代码分析失败');
    }
});

router.post('/projects/:projectId/reindex', async (req, res) => {
    try {
        const projectId = parseProjectId(req.params.projectId);
        const project = await Project.findById(projectId);
        if (await project.isProcessing()) {
            return res.status(409).json({
                success: false,
                message: '项目已有任务正在执行'
            });
        }

        const task = await ProcessingTask.create({
            project_id: projectId,
            task_type: 'index'
        });
        res.status(202).json({
            success: true,
            message: 'RAG索引任务已创建',
            data: {
                project_id: projectId,
                task_id: task.id
            }
        });
    } catch (error) {
        handleError(error, res, '创建RAG索引任务失败');
    }
});

function parseProjectId(value) {
    const projectId = parseInt(value, 10);
    if (Number.isNaN(projectId)) {
        const error = new Error('无效的项目ID');
        error.status = 400;
        throw error;
    }
    return projectId;
}

function handleError(error, res, fallbackMessage) {
    const notFound = error.message.includes('不存在');
    const validation = error.name === 'ValidationError' ||
        error.message.includes('尚未建立') ||
        error.message.includes('请配置');
    const status = error.statusCode || error.status ||
        (notFound ? 404 : validation ? 400 : 500);

    res.status(status).json({
        success: false,
        message: status === 500 ? fallbackMessage : error.message,
        error: error.message
    });
}

module.exports = router;
