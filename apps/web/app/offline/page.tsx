import { appHref } from "../../lib/demo-mode";
export default function OfflinePage() {
  return (
    <main className="center-page">
      <section className="setup-card">
        <h1>暂时无法连接店铺数据</h1>
        <p className="field-help">有未提交的编辑时，请保留原页面，联网后再保存。</p>
        <a className="primary-action offline-refresh" href={appHref("/")}>
          联网后刷新页面
        </a>
      </section>
    </main>
  );
}
