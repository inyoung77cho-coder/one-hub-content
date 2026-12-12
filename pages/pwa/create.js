// [M1-4/허브] 창작 탭 — 지금은 빈 상태와 한곳노래 창작실로 가는 문만. 요약·기록은 M2 에서 채운다.
import AppHeader from "../../components/AppHeader";
import BottomNav from "../../components/BottomNav";
import { SONG_STUDIO_URL } from "../../lib/hubV2";

export default function CreatePage() {
  return (
    <div className="cr pwa-shell">
      <AppHeader />
      <main className="cr-main">
        <h1 className="cr-title">🎨 창작</h1>
        <section className="cr-card">
          <p className="cr-text">그림을 고르고 노래를 만드는 곳은 한곳노래 창작실이에요</p>
          <a className="cr-btn" href={SONG_STUDIO_URL} target="_blank" rel="noopener noreferrer">한곳노래 창작실 열기</a>
        </section>
      </main>
      <BottomNav active="create" />
      <style jsx>{`
        .cr { max-width: 480px; margin: 0 auto; padding: 0 14px var(--nav-clearance-fab); font-family: var(--font-sans); color: var(--color-ink); min-height: 100vh; background: var(--color-bg); }
        .cr-main { padding-top: 6px; }
        .cr-title { font-size: var(--fs-5); font-weight: 800; margin: 8px 2px 12px; }
        .cr-card { background: var(--color-card); border: 1px solid var(--color-line); border-radius: var(--radius-card, 14px); padding: 28px 16px; box-shadow: var(--shadow-card); text-align: center; }
        .cr-text { margin: 0 0 18px; font-size: var(--fs-4); line-height: 1.6; color: var(--color-ink-2); word-break: keep-all; }
        .cr-btn { display: flex; align-items: center; justify-content: center; min-height: 48px; border-radius: var(--radius-md); background: var(--color-primary); color: var(--color-on-primary); font-size: var(--fs-4); font-weight: 800; text-decoration: none; }
      `}</style>
    </div>
  );
}
