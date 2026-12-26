import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ErrorBoundary } from 'react-error-boundary';
import { ErrorFallback } from '@/components/ErrorFallback';
import './index.css';

/**
 * 应用入口。
 *
 * 改造后不再需要跨窗口消息桥接：用户端与管理后台都直接连接
 * 同一个后端数据库服务（默认 127.0.0.1:8787），数据天然一致。
 */
async function bootstrap() {
  const root = createRoot(document.getElementById('root')!);
  try {
    const { default: App } = import.meta.env.TWT_ADMIN_APP ? await import('./admin-app') : await import('./app');
    root.render(
      <StrictMode>
        <BrowserRouter basename={import.meta.env.MIAODA_CLIENT_BASE_PATH || '/'}>
          <ErrorBoundary FallbackComponent={ErrorFallback}>
            <App />
          </ErrorBoundary>
        </BrowserRouter>
      </StrictMode>,
    );
  } catch (error) {
    root.render(<div className="mx-auto max-w-lg space-y-4 p-8"><h1 className="text-xl font-bold">应用加载失败</h1><p>{error instanceof Error ? error.message : '初始化失败'}</p><p>请确认后端服务已启动（运行 npm run api），然后刷新页面。</p><button className="rounded border px-4 py-2" onClick={() => window.location.reload()}>重新加载</button></div>);
  }
}

void bootstrap();
