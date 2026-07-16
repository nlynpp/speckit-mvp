/**
 * 任务管理路由
 *
 * 功能：
 * - 任务状态查询
 * - 任务进度更新
 * - 任务取消
 */

const express = require('express');
const router = express.Router();
const ProcessingTask = require('../../models/ProcessingTask');

/**
 * 获取待处理任务
 */
router.get('/pending', async (req, res) => {
    try {
        const tasks = await ProcessingTask.findPending();

        res.json({
            success: true,
            data: tasks.map(task => task.getDetails())
        });
    } catch (error) {
        console.error('获取待处理任务失败:', error);
        res.status(500).json({
            success: false,
            message: '获取待处理任务失败',
            error: error.message
        });
    }
});

/**
 * 获取正在执行的任务
 */
router.get('/active', async (req, res) => {
    try {
        const tasks = await ProcessingTask.findRunning();
        res.json({
            success: true,
            data: tasks.map(task => task.getDetails())
        });
    } catch (error) {
        console.error('获取运行中任务失败:', error);
        res.status(500).json({
            success: false,
            message: '获取运行中任务失败',
            error: error.message
        });
    }
});

/**
 * 获取任务状态
 */
router.get('/:taskId', async (req, res) => {
    try {
        const taskId = parseInt(req.params.taskId, 10);
        if (Number.isNaN(taskId)) {
            return res.status(400).json({
                success: false,
                message: '无效的任务ID'
            });
        }

        const task = await ProcessingTask.findById(taskId);
        res.json({
            success: true,
            data: task.getDetails()
        });
    } catch (error) {
        console.error('获取任务状态失败:', error);
        const notFound = error.message.includes('不存在');
        res.status(notFound ? 404 : 500).json({
            success: false,
            message: notFound ? '任务不存在' : '获取任务状态失败',
            error: error.message
        });
    }
});

/**
 * 取消任务
 */
router.post('/cancel', async (req, res) => {
    try {
        const taskId = parseInt(req.body.task_id, 10);
        if (Number.isNaN(taskId)) {
            return res.status(400).json({
                success: false,
                message: 'task_id 为必填项'
            });
        }

        const task = await ProcessingTask.findById(taskId);
        await task.cancel();

        res.json({
            success: true,
            message: '任务已取消',
            data: task.getDetails()
        });
    } catch (error) {
        console.error('取消任务失败:', error);
        const notFound = error.message.includes('不存在');
        res.status(notFound ? 404 : 500).json({
            success: false,
            message: notFound ? '任务不存在' : '取消任务失败',
            error: error.message
        });
    }
});

module.exports = router;
