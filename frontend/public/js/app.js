/**
 * 轻量级AI代码知识库 - 主应用入口
 *
 * 主要功能：
 * - 应用初始化和路由管理
 * - 页面切换和状态管理
 * - 组件初始化和事件绑定
 */

// 等待全局变量加载完成
function waitForGlobals() {
    return new Promise((resolve, reject) => {
        let attempts = 0;
        const maxAttempts = 100; // 最多等待1秒
        
        const checkGlobals = () => {
            attempts++;
            
            if (window.api && window.domUtils && window.storage &&
                window.ProjectCard && window.ImportForm && window.ProgressBar &&
                window.SearchBox && window.SearchResult) {
                console.log('所有全局变量已加载完成');
                resolve();
            } else if (attempts >= maxAttempts) {
                console.error('等待全局变量超时，已加载的变量:', {
                    api: !!window.api,
                    domUtils: !!window.domUtils,
                    storage: !!window.storage,
                    ProjectCard: !!window.ProjectCard,
                    ImportForm: !!window.ImportForm,
                    ProgressBar: !!window.ProgressBar,
                    SearchBox: !!window.SearchBox,
                    SearchResult: !!window.SearchResult
                });
                reject(new Error('等待全局变量超时'));
            } else {
                setTimeout(checkGlobals, 10);
            }
        };
        checkGlobals();
    });
}

class App {
    constructor() {
        this.currentPage = 'dashboard';
        this.components = {};
        this.api = window.api;
        this.storage = window.storage;
        this.dom = window.domUtils;
        this.activeTaskId = null;
        this.taskPollTimer = null;
        this.projects = [];

        this.init();
    }

    /**
     * 应用初始化
     */
    async init() {
        try {
            // 初始化组件
            await this.initComponents();

            // 绑定事件
            this.bindEvents();

            // 加载初始数据
            await this.loadInitialData();

            console.log('应用初始化完成');
        } catch (error) {
            console.error('应用初始化失败:', error);
            this.showNotification('应用初始化失败', 'error');
        }
    }

    /**
     * 初始化组件
     */
    async initComponents() {
        // 导入表单组件
        this.components.importForm = new window.ImportForm({
            onSubmit: this.handleImportSubmit.bind(this),
            onCancel: this.handleImportCancel.bind(this)
        });

        // 进度条组件
        this.components.progressBar = new window.ProgressBar({
            container: document.getElementById('progress-container'),
            onCancel: this.handleProgressCancel.bind(this)
        });

        // 搜索框组件
        this.components.searchBox = new window.SearchBox({
            input: document.getElementById('search-input'),
            button: document.getElementById('search-btn'),
            onSearch: this.handleSearch.bind(this)
        });

        // 项目卡片组件
        this.components.projectCard = new window.ProjectCard({
            onView: this.handleProjectView.bind(this),
            onDelete: this.handleProjectDelete.bind(this),
            onRegenerate: this.handleProjectRegenerate.bind(this),
            onExport: this.handleProjectExport.bind(this)
        });

        // 搜索结果组件
        this.components.searchResult = new window.SearchResult({
            container: document.getElementById('search-results'),
            onSelect: this.handleSearchResultSelect.bind(this),
            onLoadMore: this.handleSearchLoadMore.bind(this)
        });
    }

    /**
     * 绑定事件
     */
    bindEvents() {
        // 导航按钮事件
        document.querySelectorAll('.nav-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const page = e.target.dataset.page;
                this.switchPage(page);
            });
        });

        // 仪表板按钮事件
        document.getElementById('import-project-btn')?.addEventListener('click', () => {
            this.components.importForm.show();
        });

        document.getElementById('view-stats-btn')?.addEventListener('click', () => {
            this.switchPage('projects');
        });

        document.getElementById('global-search-btn')?.addEventListener('click', () => {
            this.switchPage('search');
            document.getElementById('search-input').focus();
        });

        document.getElementById('rag-submit')?.addEventListener('click', () => {
            this.handleRagQuery();
        });
        document.getElementById('rag-project')?.addEventListener('change', (event) => {
            this.loadRagIndexStatus(event.target.value);
        });

        // 新建项目按钮
        document.getElementById('new-project-btn')?.addEventListener('click', () => {
            this.components.importForm.show();
        });

        // 键盘快捷键
        document.addEventListener('keydown', (e) => {
            // Ctrl+F 或 Cmd+F 快速搜索
            if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
                e.preventDefault();
                this.switchPage('search');
                document.getElementById('search-input').focus();
            }

            // ESC 关闭模态框
            if (e.key === 'Escape') {
                this.closeAllModals();
            }
        });

        // 窗口关闭事件
        window.addEventListener('beforeunload', (e) => {
            // 如果有正在进行的任务，提示用户
            if (this.hasActiveTasks()) {
                e.preventDefault();
                e.returnValue = '有任务正在进行中，确定要离开吗？';
            }
        });
    }

    /**
     * 加载初始数据
     */
    async loadInitialData() {
        try {
            // 加载项目列表
            await this.loadProjects();

            // 恢复搜索状态
            this.restoreSearchState();

            // 检查未完成的任务
            await this.checkPendingTasks();
        } catch (error) {
            console.error('加载初始数据失败:', error);
        }
    }

    /**
     * 切换页面
     */
    switchPage(pageName) {
        // 更新导航状态
        document.querySelectorAll('.nav-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.page === pageName);
        });

        // 切换页面显示
        document.querySelectorAll('.page').forEach(page => {
            page.classList.toggle('active', page.id === `${pageName}-page`);
        });

        this.currentPage = pageName;

        // 页面切换后的特殊处理
        if (pageName === 'projects') {
            this.loadProjects();
        } else if (pageName === 'search') {
            document.getElementById('search-input').focus();
        } else if (pageName === 'rag') {
            this.loadRagProjects();
        }

        // 保存页面状态
        this.storage.set('currentPage', pageName);
    }

    /**
     * 处理导入提交
     */
    async handleImportSubmit(data) {
        try {
            this.components.importForm.hide();
            this.components.progressBar.show('正在导入项目...');

            const response = await this.api.post('/projects', data);

            if (response.success) {
                if (response.data.task_id) {
                    this.showNotification('项目导入任务已启动', 'success');
                    this.startProjectProcessing(response.data.task_id);
                } else {
                    this.components.progressBar.hide();
                    this.showNotification(
                        '项目记录已创建；当前版本尚未接入后台代码分析任务',
                        'warning'
                    );
                }
                this.switchPage('projects');
            } else {
                throw new Error(response.message || '导入失败');
            }
        } catch (error) {
            console.error('导入项目失败:', error);
            this.showNotification(`导入失败: ${error.message}`, 'error');
            this.components.progressBar.hide();
        }
    }

    /**
     * 处理导入取消
     */
    handleImportCancel() {
        // 修复无限递归问题：不再调用hide()，因为hide()已经会调用这个方法
        // 直接关闭模态框即可
        const modal = document.getElementById('import-dialog');
        if (modal) {
            modal.classList.remove('active');
        }
    }

    /**
     * 处理进度取消
     */
    async handleProgressCancel() {
        try {
            if (this.activeTaskId) {
                await this.api.post('/tasks/cancel', {
                    task_id: this.activeTaskId
                });
            }
            this.stopTaskPolling();
            this.components.progressBar.hide();
            this.showNotification('任务已取消', 'warning');
        } catch (error) {
            console.error('取消任务失败:', error);
        }
    }

    /**
     * 处理搜索
     */
    async handleSearch(query, filters) {
        try {
            this.showSearchLoading();

            const response = await this.api.get('/search', {
                q: query,
                filters: JSON.stringify(filters)
            });

            this.displaySearchResults(response.data.results);
            this.saveSearchState(query, filters);
        } catch (error) {
            console.error('搜索失败:', error);
            this.showNotification(`搜索失败: ${error.message}`, 'error');
            this.hideSearchLoading();
        }
    }

    /**
     * 处理搜索结果选择
     */
    handleSearchResultSelect(result) {
        console.log('搜索结果选择:', result);
        // 这里可以实现跳转到具体结果的功能
        this.showNotification('详情功能开发中...', 'warning');
    }

    /**
     * 处理搜索加载更多
     */
    async handleSearchLoadMore(query, offset) {
        try {
            const response = await this.api.get('/search', {
                q: query,
                offset: offset,
                limit: 20
            });

            return response.data;
        } catch (error) {
            console.error('加载更多搜索结果失败:', error);
            return [];
        }
    }

    /**
     * 处理项目查看
     */
    handleProjectView(projectId) {
        // 跳转到项目详情页面（后续实现）
        console.log('查看项目:', projectId);
        this.showNotification('项目详情功能开发中...', 'warning');
    }

    /**
     * 处理项目删除
     */
    async handleProjectDelete(projectId) {
        if (!confirm('确定要删除这个项目吗？此操作不可撤销。')) {
            return;
        }

        try {
            await this.api.delete(`/projects/${projectId}`);
            this.showNotification('项目删除成功', 'success');
            this.loadProjects(); // 重新加载项目列表
        } catch (error) {
            console.error('删除项目失败:', error);
            this.showNotification(`删除失败: ${error.message}`, 'error');
        }
    }

    /**
     * 处理项目重新生成
     */
    async handleProjectRegenerate(projectId) {
        try {
            const response = await this.api.post(`/projects/${projectId}/regenerate`);
            this.showNotification('开始重新生成文档', 'success');
            if (response.data?.task_id) {
                this.startProjectProcessing(response.data.task_id);
            }
        } catch (error) {
            console.error('重新生成失败:', error);
            this.showNotification(`重新生成失败: ${error.message}`, 'error');
        }
    }

    /**
     * 处理项目导出
     */
    async handleProjectExport(projectId, format) {
        try {
            const response = await this.api.post(`/projects/${projectId}/export`, {
                format: format
            });

            if (response.success) {
                // 下载文件
                this.downloadFile(response.data.url, response.data.filename);
                this.showNotification('文档导出成功', 'success');
            }
        } catch (error) {
            console.error('导出失败:', error);
            this.showNotification(`导出失败: ${error.message}`, 'error');
        }
    }

    /**
     * 加载项目列表
     */
    async loadProjects() {
        try {
            const response = await this.api.get('/projects');
            this.projects = response.data || [];
            this.displayProjects(response.data);
        } catch (error) {
            console.error('加载项目列表失败:', error);
            this.showNotification('加载项目列表失败', 'error');
        }
    }

    /**
     * 显示项目列表
     */
    displayProjects(projects) {
        const container = document.getElementById('projects-list');

        if (!projects || projects.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-state-icon">📁</div>
                    <div class="empty-state-title">还没有项目</div>
                    <div class="empty-state-description">
                        点击"新建项目"按钮来导入你的第一个代码项目
                    </div>
                    <button class="btn btn-primary" onclick="app.components.importForm.show()">
                        新建项目
                    </button>
                </div>
            `;
            return;
        }

        container.innerHTML = projects.map(project =>
            this.components.projectCard.render(project)
        ).join('');

        // 绑定项目卡片事件
        this.components.projectCard.bindEvents();
    }

    /**
     * 显示搜索结果
     */
    displaySearchResults(results) {
        const container = document.getElementById('search-results');

        if (!results || results.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-state-icon">🔍</div>
                    <div class="empty-state-title">没有找到结果</div>
                    <div class="empty-state-description">
                        尝试使用不同的关键词或检查拼写
                    </div>
                </div>
            `;
            return;
        }

        container.innerHTML = results.map(result => {
            const title = result.title || result.name || '未命名';
            const content = result.content || result.snippet || '';
            const filePath = result.file_path || result.path || '';
            const contentType = result.content_type || result.type || '';
            const projectName = result.project_name || '';
            
            return `
                <div class="search-result-item">
                    <div class="result-header">
                        <h4 class="result-title">${this.escapeHtml(title)}</h4>
                        <span class="result-type">${this.escapeHtml(contentType)}</span>
                    </div>
                    <div class="result-content">
                        <pre><code>${this.escapeHtml(content)}</code></pre>
                    </div>
                    <div class="result-footer">
                        <span class="result-project">📁 ${this.escapeHtml(projectName)}</span>
                        <span class="result-path">${this.escapeHtml(filePath)}</span>
                    </div>
                </div>
            `;
        }).join('');
    }

    /**
     * HTML转义
     */
    escapeHtml(text) {
        if (!text) return '';
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    /**
     * 开始项目处理
     */
    startProjectProcessing(taskId) {
        this.stopTaskPolling();
        this.activeTaskId = taskId;
        let attempts = 0;
        const maxAttempts = 300;

        const poll = async () => {
            try {
                attempts++;
                const response = await this.api.get(`/tasks/${taskId}`);
                const task = response.data;

                this.components.progressBar.update(
                    task.progress,
                    task.status_message
                );

                if (task.status === 'completed') {
                    this.stopTaskPolling();
                    this.components.progressBar.hide();
                    this.showNotification('项目处理完成', 'success');
                    this.loadProjects();
                    return;
                }

                if (['failed', 'cancelled'].includes(task.status)) {
                    this.stopTaskPolling();
                    this.components.progressBar.hide();
                    this.showNotification(
                        `项目处理已停止: ${task.error_message || task.status_message}`,
                        'error'
                    );
                    return;
                }

                if (attempts >= maxAttempts) {
                    this.stopTaskPolling();
                    this.components.progressBar.hide();
                    this.showNotification('任务状态查询超时，请稍后刷新查看', 'warning');
                    return;
                }

                this.taskPollTimer = setTimeout(poll, 2000);
            } catch (error) {
                console.error('轮询任务状态失败:', error);
                this.stopTaskPolling();
                this.components.progressBar.hide();
                this.showNotification(`任务状态查询失败: ${error.message}`, 'error');
            }
        };

        poll();
    }

    /**
     * 加载可用于RAG分析的项目。
     */
    async loadRagProjects() {
        try {
            const response = await this.api.get('/projects');
            this.projects = response.data || [];
            const select = document.getElementById('rag-project');
            const currentValue = select.value;
            const completed = this.projects.filter(project =>
                project.status === 'completed'
            );

            select.innerHTML = [
                '<option value="">请选择已完成导入的项目</option>',
                ...completed.map(project =>
                    `<option value="${project.id}">${this.escapeHtml(project.name)}</option>`
                )
            ].join('');

            if (completed.some(project => String(project.id) === currentValue)) {
                select.value = currentValue;
            }
            await this.loadRagIndexStatus(select.value);
        } catch (error) {
            this.showNotification(`加载RAG项目失败: ${error.message}`, 'error');
        }
    }

    async loadRagIndexStatus(projectId) {
        const status = document.getElementById('rag-index-status');
        if (!projectId) {
            status.textContent = '';
            return;
        }

        try {
            const response = await this.api.get(`/rag/projects/${projectId}/stats`);
            status.textContent = response.data.indexed
                ? `已索引 ${response.data.chunk_count} 个代码块`
                : '项目尚未建立RAG索引';
            status.className = response.data.indexed
                ? 'rag-index-status ready'
                : 'rag-index-status warning';
        } catch (error) {
            status.textContent = '无法读取索引状态';
            status.className = 'rag-index-status warning';
        }
    }

    async handleRagQuery() {
        const projectId = document.getElementById('rag-project').value;
        const question = document.getElementById('rag-question').value.trim();
        const button = document.getElementById('rag-submit');
        const result = document.getElementById('rag-result');

        if (!projectId) {
            this.showNotification('请选择已完成导入的项目', 'warning');
            return;
        }
        if (question.length < 3) {
            this.showNotification('请输入具体的代码分析任务', 'warning');
            return;
        }

        button.disabled = true;
        button.textContent = '分析中...';
        result.innerHTML = '<div class="rag-loading">正在检索相关代码并调用大模型...</div>';

        try {
            const response = await this.api.request(
                `/rag/projects/${projectId}/query`,
                {
                    method: 'POST',
                    body: { question },
                    timeout: 240000
                }
            );
            this.displayRagResult(response.data);
        } catch (error) {
            result.innerHTML = `
                <div class="rag-error">
                    <strong>分析失败</strong>
                    <p>${this.escapeHtml(error.message)}</p>
                </div>
            `;
        } finally {
            button.disabled = false;
            button.textContent = '开始分析';
        }
    }

    displayRagResult(data) {
        const result = document.getElementById('rag-result');
        const answer = this.escapeHtml(data.answer || '')
            .replace(/\n/g, '<br>');
        const sources = (data.sources || []).map(source => `
            <li>
                <code>${this.escapeHtml(source.path)}</code>
                <span>第 ${source.start_line}-${source.end_line} 行</span>
                <span>向量相似度 ${(
                    Math.max(0, Math.min(1, Number(source.vector_score) || 0)) * 100
                ).toFixed(1)}%</span>
                <span>重排分 ${Number(source.score || 0).toFixed(4)}</span>
            </li>
        `).join('');

        result.innerHTML = `
            <article class="rag-answer">
                <header>
                    <h3>分析结果</h3>
                    <span>${this.escapeHtml(data.model || '')}</span>
                </header>
                <div class="rag-answer-content">${answer}</div>
            </article>
            <section class="rag-sources">
                <h3>检索来源</h3>
                <ul>${sources || '<li>没有返回来源</li>'}</ul>
            </section>
        `;
    }

    stopTaskPolling() {
        if (this.taskPollTimer) {
            clearTimeout(this.taskPollTimer);
            this.taskPollTimer = null;
        }
        this.activeTaskId = null;
    }

    /**
     * 检查未完成的任务
     */
    async checkPendingTasks() {
        try {
            const response = await this.api.get('/tasks/active');

            if (response.data && response.data.length > 0) {
                // 只恢复真正运行中的任务；pending 任务应由 Worker 先领取。
                const task = response.data[0];
                this.startProjectProcessing(task.id);
                this.showNotification('发现未完成的任务，已恢复处理', 'warning');
            }
        } catch (error) {
            console.error('检查待处理任务失败:', error);
        }
    }

    /**
     * 显示通知
     */
    showNotification(message, type = 'info', title = null) {
        const notification = document.createElement('div');
        notification.className = `notification ${type}`;

        const icon = {
            success: '✅',
            error: '❌',
            warning: '⚠️',
            info: 'ℹ️'
        }[type] || 'ℹ️';

        notification.innerHTML = `
            <div class="notification-icon">${icon}</div>
            <div class="notification-content">
                ${title ? `<div class="notification-title">${title}</div>` : ''}
                <div class="notification-message">${message}</div>
            </div>
            <button class="notification-close">&times;</button>
        `;

        const container = document.getElementById('notifications');
        container.appendChild(notification);

        // 绑定关闭事件
        notification.querySelector('.notification-close').addEventListener('click', () => {
            notification.remove();
        });

        // 自动关闭
        setTimeout(() => {
            if (notification.parentNode) {
                notification.remove();
            }
        }, 5000);
    }

    /**
     * 关闭所有模态框
     */
    closeAllModals() {
        document.querySelectorAll('.modal.active').forEach(modal => {
            modal.classList.remove('active');
        });
    }

    /**
     * 保存搜索状态
     */
    saveSearchState(query, filters) {
        this.storage.set('lastSearch', { query, filters });
    }

    /**
     * 恢复搜索状态
     */
    restoreSearchState() {
        const lastSearch = this.storage.get('lastSearch');
        if (lastSearch) {
            document.getElementById('search-input').value = lastSearch.query;

            // 恢复过滤器状态
            Object.keys(lastSearch.filters).forEach(key => {
                const checkbox = document.getElementById(`filter-${key}`);
                if (checkbox) {
                    checkbox.checked = lastSearch.filters[key];
                }
            });
        }
    }

    /**
     * 显示搜索加载状态
     */
    showSearchLoading() {
        const container = document.getElementById('search-results');
        container.innerHTML = `
            <div class="loading-spinner">
                <div class="loading"></div>
                <p>正在搜索...</p>
            </div>
        `;
    }

    /**
     * 隐藏搜索加载状态
     */
    hideSearchLoading() {
        // 在显示结果时自动隐藏
    }

    /**
     * 下载文件
     */
    downloadFile(url, filename) {
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    }

    /**
     * 检查是否有活跃任务
     */
    hasActiveTasks() {
        return document.getElementById('progress-container').classList.contains('hidden') === false;
    }
}

// 应用启动
document.addEventListener('DOMContentLoaded', async () => {
    try {
        console.log('开始初始化应用...');
        await waitForGlobals();
        console.log('全局变量加载完成，创建应用实例...');
        window.app = new App();
        console.log('应用初始化完成');
    } catch (error) {
        console.error('应用初始化失败:', error);
        
        // 显示错误信息给用户
        const errorDiv = document.createElement('div');
        errorDiv.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: #ff4444;
            color: white;
            padding: 15px;
            border-radius: 5px;
            z-index: 10000;
            max-width: 400px;
        `;
        errorDiv.innerHTML = `
            <h4>应用初始化失败</h4>
            <p>${error.message}</p>
            <button onclick="location.reload()" style="margin-top: 10px; padding: 5px 10px;">重新加载</button>
        `;
        document.body.appendChild(errorDiv);
    }
});

// 全局错误处理
window.addEventListener('error', (e) => {
    console.error('全局错误:', e.error);
    if (window.app) {
        window.app.showNotification('应用发生错误，请刷新页面重试', 'error');
    }
});

// 未处理的Promise拒绝
window.addEventListener('unhandledrejection', (e) => {
    console.error('未处理的Promise拒绝:', e.reason);
    if (window.app) {
        window.app.showNotification('网络请求失败，请检查连接', 'error');
    }
});
