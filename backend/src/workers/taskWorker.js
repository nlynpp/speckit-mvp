/**
 * SQLite任务队列执行器。
 *
 * MVP阶段使用单进程串行消费，避免同一数据库上的并发写入冲突。
 */
const ProcessingTask = require('../models/ProcessingTask');
const Project = require('../models/Project');
const { database } = require('../utils/database');
const { projectProcessor } = require('../services/projectProcessor');
const { logger } = require('../utils/logger');

class TaskWorker {
    constructor() {
        this.intervalMs = parseInt(process.env.TASK_WORKER_INTERVAL) || 1000;
        this.timer = null;
        this.processing = false;
    }

    async start() {
        await this.recoverInterruptedTasks();
        if (this.timer) {
            return;
        }
        this.timer = setInterval(() => this.tick(), this.intervalMs);
        this.timer.unref?.();
        await this.tick();
        logger.info('后台任务Worker已启动', { intervalMs: this.intervalMs });
    }

    stop() {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    async tick() {
        if (this.processing) {
            return;
        }
        this.processing = true;

        try {
            const [task] = await ProcessingTask.findPending(1);
            if (!task) {
                return;
            }
            await this.execute(task);
        } catch (error) {
            logger.error('后台任务轮询失败', { error: error.message });
        } finally {
            this.processing = false;
        }
    }

    async execute(task) {
        await task.start();
        try {
            let result;
            if (task.task_type === 'import') {
                result = await projectProcessor.importProject(task);
            } else if (task.task_type === 'index') {
                result = await projectProcessor.reindexProject(task);
            } else {
                throw new Error(`暂不支持的后台任务类型: ${task.task_type}`);
            }
            await task.complete(result);
        } catch (error) {
            await task.fail(error.message);
            try {
                const project = await Project.findById(task.project_id);
                await project.updateStatus('failed', error.message);
            } catch (projectError) {
                logger.error('更新失败项目状态时出错', {
                    projectId: task.project_id,
                    error: projectError.message
                });
            }
        }
    }

    async recoverInterruptedTasks() {
        await database.run(
            `UPDATE processing_tasks
             SET status = 'pending',
                 progress = 0,
                 status_message = '服务重启，任务等待重新执行',
                 started_at = NULL
             WHERE status = 'running'`
        );
    }
}

const taskWorker = new TaskWorker();

module.exports = { TaskWorker, taskWorker };
