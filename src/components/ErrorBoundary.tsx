import { Component, type ErrorInfo, type ReactNode } from 'react';
import { tr } from '../i18n';
import { reportRendererError } from '../utils/errorCapture';

/**
 * 兜住 React 渲染期异常，避免整个界面白屏；错误同时上报到主进程日志。
 * 用 tr() 而非 t()：错误发生在组件树之外，Provider 可能已经一起挂掉。
 */
export default class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportRendererError(tr('界面渲染异常：{msg}', { msg: error.message }), {
      level: 'error',
      stack: `${error.stack || ''}\n${info.componentStack || ''}`,
    });
  }

  private reset = () => this.setState({ error: null });

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="fatal-fallback">
        <h2>{tr('界面遇到错误')}</h2>
        <p>{tr('错误已写入运行日志，可在「⚠ 日志」中查看。可尝试重新加载界面。')}</p>
        <pre>{this.state.error.message}</pre>
        <div className="fatal-actions">
          <button className="btn" onClick={this.reset}>{tr('重试')}</button>
          <button className="btn" onClick={() => window.location.reload()}>{tr('重新加载')}</button>
        </div>
      </div>
    );
  }
}
