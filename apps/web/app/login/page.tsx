import type { Metadata } from "next";
import { LoginForm } from "./login-form";
import { BrandMark } from "../ui/primitives";
import { appHref, isPortfolioDemo } from "../../lib/demo-mode";

export const metadata: Metadata = {
  title: "登录 · Massage note",
};

export default function LoginPage() {
  return (
    <main className="login-page">
      <header className="login-brand">
        <BrandMark />
        <span>Massage note</span>
      </header>
      {isPortfolioDemo ? (
        <section className="login-card">
          <h1>Portfolio demo / 作品演示</h1>
          <p className="field-help">Synthetic data / 虚构数据</p>
          <a className="primary-action button-link" href={appHref("/")}>
            Explore demo / 进入演示
          </a>
        </section>
      ) : (
        <LoginForm />
      )}
    </main>
  );
}
